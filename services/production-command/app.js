const express = require('express');
const cors = require('cors');
const winston = require('winston');
const { v4: uuidv4 } = require('uuid');

const { openDatabase } = require('./db');
const { startOutboxPublisher } = require('./outbox');
const { connectWithRetry } = require('./shared/amqp');
const { ROUTING_KEYS } = require('./shared/topology');
const domain = require('./aggregate');

const PORT = process.env.PORT || 3000;
const DB_PATH = process.env.DB_PATH || './production.db';
const RABBITMQ_URL = process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672';
const AGG_TYPE = 'EpisodeProduction';

const logger = winston.createLogger({
  level: 'info',
  defaultMeta: { service: 'production-command' },
  format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
  transports: [new winston.transports.Console()],
});

const app = express();
app.use(cors());
app.use(express.json({ limit: '256kb' }));

const db = openDatabase(DB_PATH);
logger.info('SQLite write model ready', { dbPath: DB_PATH });

let publisher = null;
let rabbitReady = false;

(async () => {
  const conn = await connectWithRetry(RABBITMQ_URL, logger);
  publisher = startOutboxPublisher({ db, connection: conn, logger });
  rabbitReady = true;
})();

// --- Persistence helpers -----------------------------------------------------

function rowToState(row) {
  if (!row) return null;
  return {
    productionId: row.production_id,
    animeTitle: row.anime_title,
    season: row.season,
    episode: row.episode,
    currentStage: row.current_stage,
    stageState: row.stage_state,
    status: row.status,
    blockerReason: row.blocker_reason,
    version: row.version,
  };
}

const loadState = (id) =>
  rowToState(db.prepare('SELECT * FROM episode_production WHERE production_id=?').get(id));

// Persists new aggregate state + domain event + outbox message + idempotency record
// atomically. `previousVersion` null means INSERT (create); otherwise UPDATE guarded by
// optimistic concurrency. Returns the command response body.
function commit({ state, eventType, previousVersion, idempotencyKey, correlationId, commandId }) {
  const now = new Date().toISOString();
  const payload = JSON.stringify(state);

  const tx = db.transaction(() => {
    if (previousVersion === null) {
      db.prepare(
        `INSERT INTO episode_production
           (production_id, anime_title, season, episode, current_stage, stage_state, status, blocker_reason, version, created_at_utc, updated_at_utc)
         VALUES (@productionId, @animeTitle, @season, @episode, @currentStage, @stageState, @status, @blockerReason, @version, @now, @now)`
      ).run({ ...state, now });
    } else {
      const res = db
        .prepare(
          `UPDATE episode_production
             SET current_stage=@currentStage, stage_state=@stageState, status=@status,
                 blocker_reason=@blockerReason, version=@version, updated_at_utc=@now
           WHERE production_id=@productionId AND version=@previousVersion`
        )
        .run({ ...state, previousVersion, now });
      if (res.changes === 0) {
        throw new domain.ConcurrencyError(`Concurrent modification of ${state.productionId}`);
      }
    }

    db.prepare(
      `INSERT INTO domain_events (aggregate_id, aggregate_type, version, event_type, payload, occurred_at_utc)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(state.productionId, AGG_TYPE, state.version, eventType, payload, now);

    db.prepare(
      `INSERT INTO outbox_messages
         (message_id, aggregate_id, aggregate_type, aggregate_version, message_type, routing_key,
          payload, correlation_id, causation_id, occurred_at_utc, created_at_utc, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')`
    ).run(
      uuidv4(), state.productionId, AGG_TYPE, state.version, eventType, ROUTING_KEYS[eventType],
      payload, correlationId, commandId, now, now
    );

    const response = {
      commandId,
      aggregateId: state.productionId,
      aggregateVersion: state.version,
      status: 'ACCEPTED',
      correlationId,
    };

    if (idempotencyKey) {
      db.prepare(
        `INSERT INTO processed_commands (idempotency_key, production_id, response_json, created_at_utc)
         VALUES (?, ?, ?, ?)`
      ).run(idempotencyKey, state.productionId, JSON.stringify(response), now);
    }
    return response;
  });

  return tx();
}

// Wraps a command handler: idempotency check, domain execution, commit, error mapping.
function handle(req, res, { create = false, run }) {
  const correlationId = req.get('X-Correlation-Id') || uuidv4();
  const idempotencyKey = req.get('Idempotency-Key') || null;
  const commandId = uuidv4();

  try {
    if (idempotencyKey) {
      const prior = db
        .prepare('SELECT response_json FROM processed_commands WHERE idempotency_key=?')
        .get(idempotencyKey);
      if (prior) return res.status(202).json(JSON.parse(prior.response_json)); // replay, no re-execution
    }

    let previousVersion = null;
    let state = null;
    if (!create) {
      state = loadState(req.params.id);
      if (!state) return res.status(404).json({ error: 'Production not found' });
      previousVersion = state.version;
    }

    const { state: nextState, eventType } = run(state);
    const response = commit({
      state: nextState, eventType, previousVersion, idempotencyKey, correlationId, commandId,
    });
    logger.info('Command accepted', { commandId, correlationId, eventType, aggregateId: nextState.productionId, version: nextState.version });
    return res.status(202).json(response);
  } catch (err) {
    const httpStatus = err.httpStatus || 500;
    if (httpStatus >= 500) logger.error('Command failed', { err: err.message, stack: err.stack });
    return res.status(httpStatus).json({ error: err.message, type: err.name, correlationId });
  }
}

// --- Command endpoints (business intent, not CRUD) ---------------------------

app.post('/api/productions/start', (req, res) =>
  handle(req, res, {
    create: true,
    run: () =>
      domain.startEpisodeProduction({
        productionId: uuidv4(),
        animeTitle: req.body.animeTitle,
        season: req.body.season,
        episode: req.body.episode,
      }),
  })
);

app.post('/api/productions/:id/stages/:stage/start', (req, res) =>
  handle(req, res, {
    run: (state) =>
      domain.startProductionStage(state, { stage: req.params.stage, expectedVersion: req.body.expectedVersion }),
  })
);

app.post('/api/productions/:id/stages/:stage/complete', (req, res) =>
  handle(req, res, {
    run: (state) =>
      domain.completeProductionStage(state, { stage: req.params.stage, expectedVersion: req.body.expectedVersion }),
  })
);

app.post('/api/productions/:id/blockers', (req, res) =>
  handle(req, res, {
    run: (state) =>
      domain.reportProductionBlocker(state, { reason: req.body.reason, expectedVersion: req.body.expectedVersion }),
  })
);

app.post('/api/productions/:id/blockers/resolve', (req, res) =>
  handle(req, res, {
    run: (state) => domain.resolveProductionBlocker(state, { expectedVersion: req.body.expectedVersion }),
  })
);

// --- Health ------------------------------------------------------------------

app.get('/live', (req, res) => res.json({ status: 'alive' }));
app.get('/ready', (req, res) => {
  const ready = rabbitReady && publisher !== null;
  res.status(ready ? 200 : 503).json({
    status: ready ? 'ready' : 'starting',
    rabbitmq: rabbitReady,
    outboxPending: publisher ? publisher.pendingCount() : null,
  });
});

app.listen(PORT, () => logger.info(`Production command service listening on ${PORT}`));
