// NEBULYNX Release Process Manager — persisted asynchronous saga (spec1 §5.5).
// Schedule command -> saga row + 3 verification requests via the outbox (commands
// exchange). Consumes verification responses idempotently (consumer_inbox + optimistic
// version + terminal guard). Timeout sweeper expires stale sagas. No transaction is
// ever held open while waiting for messages.

const express = require('express');
const cors = require('cors');
const winston = require('winston');
const { v4: uuidv4 } = require('uuid');

const { openWriteDatabase } = require('./shared/writedb');
const { startOutboxPublisher } = require('./shared/outbox');
const { buildCommandKit } = require('./shared/commandkit');
const { connectWithRetry, assertTopology, sleep } = require('./shared/amqp');
const { EXCHANGES, QUEUES, COMMAND_ROUTING_KEYS } = require('./shared/topology');
const { isValidEnvelope } = require('./shared/envelope');
const { VERIFICATIONS, verificationRequestPayload, kindOfResponseType } = require('./shared/verification');
const saga = require('./saga');

const PORT = process.env.PORT || 3000;
const DB_PATH = process.env.DB_PATH || './release.db';
const RABBITMQ_URL = process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672';
const SAGA_TIMEOUT_SECONDS = parseInt(process.env.SAGA_TIMEOUT_SECONDS || '120', 10);
const CONSUMER_NAME = 'release.process-manager';

const logger = winston.createLogger({
  level: 'info',
  defaultMeta: { service: 'release-process-manager' },
  format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
  transports: [new winston.transports.Console()],
});

const app = express();
app.use(cors());
app.use(express.json({ limit: '256kb' }));

const db = openWriteDatabase(DB_PATH, {
  aggregateDDL: `
    CREATE TABLE IF NOT EXISTS release_saga (
      saga_id            TEXT PRIMARY KEY,
      release_request_id TEXT NOT NULL,
      episode_id         TEXT NOT NULL,
      state_json         TEXT NOT NULL,
      saga_status        TEXT NOT NULL,
      timeout_at_utc     TEXT NOT NULL,
      version            INTEGER NOT NULL,
      created_at_utc     TEXT NOT NULL,
      updated_at_utc     TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_saga_status ON release_saga(saga_status, timeout_at_utc);
    CREATE INDEX IF NOT EXISTS idx_saga_request ON release_saga(release_request_id);
  `,
});
logger.info('SQLite saga store ready', { dbPath: DB_PATH });

const kit = buildCommandKit({
  db,
  logger,
  aggregateType: 'ReleaseSaga',
  idOf: (state) => state.sagaId,
  loadState: (id) => {
    const row = db.prepare('SELECT state_json FROM release_saga WHERE saga_id=?').get(id);
    return row ? JSON.parse(row.state_json) : null;
  },
  insertState: (state, now) => {
    db.prepare(
      `INSERT INTO release_saga
         (saga_id, release_request_id, episode_id, state_json, saga_status, timeout_at_utc, version, created_at_utc, updated_at_utc)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(state.sagaId, state.releaseRequestId, state.episodeId, JSON.stringify(state),
      state.sagaStatus, state.timeoutAtUtc, state.version, now, now);
  },
  updateState: (state, previousVersion, now) => {
    return db.prepare(
      `UPDATE release_saga SET state_json=?, saga_status=?, version=?, updated_at_utc=?
       WHERE saga_id=? AND version=?`
    ).run(JSON.stringify(state), state.sagaStatus, state.version, now, state.sagaId, previousVersion).changes;
  },
});

let publisher = null;
let rabbitReady = false;
let consumerReady = false;

// --- Schedule command -----------------------------------------------------------

app.post('/api/releases/schedule', (req, res) => {
  const sagaId = req.body.sagaId || uuidv4();
  const releaseRequestId = req.body.releaseRequestId || uuidv4();
  kit.handle(req, res, {
    create: true,
    run: () => {
      const { state, eventType } = saga.startSaga({
        sagaId, releaseRequestId, ...req.body, timeoutSeconds: req.body.timeoutSeconds || SAGA_TIMEOUT_SECONDS,
      });
      // The three verification requests ride the SAME transaction (transactional outbox).
      const payload = verificationRequestPayload(state);
      const extraOutbox = Object.entries(VERIFICATIONS).map(([kind, v]) => ({
        messageType: v.requestType,
        routingKey: COMMAND_ROUTING_KEYS[v.requestType],
        exchange: EXCHANGES.commands,
        aggregateId: state.sagaId,
        aggregateVersion: state.version,
        payload,
      }));
      return { state, eventType, extraOutbox };
    },
  });
});

// --- Verification response consumer ----------------------------------------------

// Inbox + saga transition + follow-up event, atomically (savepoint-nested transactions).
const applyResponse = db.transaction((env, kind, verdict, reason) => {
  const inserted = db.prepare(
    `INSERT OR IGNORE INTO consumer_inbox (consumer_name, message_id, message_type, received_at_utc, processed_at_utc)
     VALUES (?, ?, ?, ?, ?)`
  ).run(CONSUMER_NAME, env.messageId, env.messageType, new Date().toISOString(), new Date().toISOString());
  if (inserted.changes === 0) return 'duplicate-message';

  const row = db.prepare('SELECT state_json FROM release_saga WHERE saga_id=?').get(env.payload.sagaId);
  if (!row) return 'unknown-saga';
  const current = JSON.parse(row.state_json);

  const result = saga.applyVerification(current, { kind, verdict, reason });
  if (!result) return 'no-op'; // duplicate/late/terminal — inbox recorded, nothing to do

  kit.commit({
    state: result.state,
    eventType: result.eventType,
    previousVersion: current.version,
    idempotencyKey: null,
    correlationId: env.correlationId,
    commandId: env.messageId, // causation: the response message drove this transition
  });
  return result.eventType;
});

async function startResponseConsumer(conn) {
  const channel = await conn.createChannel();
  await assertTopology(channel);
  await channel.prefetch(10);

  let chain = Promise.resolve();
  channel.consume(QUEUES.releaseProcessManager.name, (msg) => {
    chain = chain.then(() => handleMessage(msg)).catch(() => {});
  });

  async function handleMessage(msg) {
    if (!msg) return;
    let env;
    try {
      env = JSON.parse(msg.content.toString());
    } catch (err) {
      logger.error('Malformed verification response -> dropping', { err: err.message });
      return channel.ack(msg);
    }
    if (!isValidEnvelope(env) || !env.payload || !env.payload.sagaId) {
      logger.error('Invalid verification response -> dropping', { messageId: env && env.messageId });
      return channel.ack(msg);
    }

    const kind = kindOfResponseType(env.messageType);
    if (!kind) {
      logger.error('Unknown response type -> dropping', { type: env.messageType });
      return channel.ack(msg);
    }
    const verdict = env.payload.verdict
      || (env.messageType === VERIFICATIONS[kind].successType ? 'VERIFIED' : 'REJECTED');

    try {
      const outcome = applyResponse(env, kind, verdict, env.payload.reason || null);
      logger.info('Verification response processed', {
        sagaId: env.payload.sagaId, kind, verdict, outcome, messageId: env.messageId,
      });
      channel.ack(msg);
    } catch (err) {
      if (err.name === 'ConcurrencyError') {
        // Optimistic clash with the timeout sweeper or another response — requeue, the
        // inbox row was rolled back with the transaction so redelivery re-applies cleanly.
        logger.warn('Saga version clash, requeueing', { sagaId: env.payload.sagaId });
        channel.nack(msg, false, true);
        return;
      }
      logger.error('Verification response failed, requeueing', { err: err.message });
      await sleep(1000);
      channel.nack(msg, false, true);
    }
  }

  consumerReady = true;
  logger.info('Saga response consumer started', { queue: QUEUES.releaseProcessManager.name });
}

// --- Timeout sweeper --------------------------------------------------------------

function sweepTimeouts() {
  try {
    const rows = db.prepare(
      `SELECT state_json FROM release_saga WHERE saga_status='IN_PROGRESS' AND timeout_at_utc <= ?`
    ).all(new Date().toISOString());
    for (const row of rows) {
      const current = JSON.parse(row.state_json);
      const result = saga.timeoutSaga(current);
      if (!result) continue;
      try {
        kit.commit({
          state: result.state, eventType: result.eventType, previousVersion: current.version,
          idempotencyKey: null, correlationId: uuidv4(), commandId: `timeout-${current.sagaId}-v${current.version}`,
        });
        logger.warn('Saga timed out', { sagaId: current.sagaId });
      } catch (err) {
        if (err.name !== 'ConcurrencyError') throw err; // a response won the race — fine
      }
    }
  } catch (err) {
    logger.error('Timeout sweep failed', { err: err.message });
  }
}
setInterval(sweepTimeouts, 5000);

// --- Startup ----------------------------------------------------------------------

(async () => {
  const conn = await connectWithRetry(RABBITMQ_URL, logger);
  publisher = startOutboxPublisher({ db, connection: conn, logger, producer: 'release-process-manager' });
  rabbitReady = true;
  await startResponseConsumer(conn);
})();

// --- Health -----------------------------------------------------------------------

app.get('/live', (req, res) => res.json({ status: 'alive' }));
app.get('/ready', (req, res) => {
  const ready = rabbitReady && consumerReady && publisher !== null;
  res.status(ready ? 200 : 503).json({
    status: ready ? 'ready' : 'starting',
    rabbitmq: rabbitReady,
    consumer: consumerReady,
    outboxPending: publisher ? publisher.pendingCount() : null,
  });
});

app.listen(PORT, () => logger.info(`Release process manager listening on ${PORT}`));
