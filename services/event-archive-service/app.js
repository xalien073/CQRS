// NEBULYNX Event Archive — immutable, replayable integration-event journal (spec1 §7).
// Consumes EVERY integration event ('#') into append-only SQLite; /admin/replay
// republishes archived envelopes with their ORIGINAL messageIds, so every consumer's
// idempotency (version guards / inboxes) makes replay safe platform-wide.

const express = require('express');
const winston = require('winston');
const Database = require('better-sqlite3');

const { connectWithRetry, assertTopology, sleep } = require('./shared/amqp');
const { EXCHANGES, QUEUES } = require('./shared/topology');
const { isValidEnvelope } = require('./shared/envelope');

const PORT = process.env.PORT || 3000;
const DB_PATH = process.env.DB_PATH || './archive.db';
const RABBITMQ_URL = process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672';

const logger = winston.createLogger({
  level: 'info',
  defaultMeta: { service: 'event-archive-service' },
  format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
  transports: [new winston.transports.Console()],
});

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.exec(`
  CREATE TABLE IF NOT EXISTS archived_events (
    message_id        TEXT PRIMARY KEY,
    message_type      TEXT NOT NULL,
    routing_key       TEXT NOT NULL,
    aggregate_id      TEXT NOT NULL,
    aggregate_type    TEXT,
    aggregate_version INTEGER NOT NULL,
    occurred_at_utc   TEXT,
    archived_at_utc   TEXT NOT NULL,
    envelope_json     TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_archive_aggregate ON archived_events(aggregate_id, aggregate_version);
  CREATE INDEX IF NOT EXISTS idx_archive_routing ON archived_events(routing_key);
`);
logger.info('Archive journal ready', { dbPath: DB_PATH });

let rabbitReady = false;
let consumerReady = false;
let publishChannel = null;
let connection = null;

const insertEvent = db.prepare(`
  INSERT OR IGNORE INTO archived_events
    (message_id, message_type, routing_key, aggregate_id, aggregate_type, aggregate_version,
     occurred_at_utc, archived_at_utc, envelope_json)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

async function startConsumer(conn) {
  const channel = await conn.createChannel();
  await assertTopology(channel);
  await channel.prefetch(50);

  channel.consume(QUEUES.archive.name, (msg) => {
    if (!msg) return;
    try {
      const env = JSON.parse(msg.content.toString());
      if (!isValidEnvelope(env)) return channel.ack(msg); // not archivable — drop
      insertEvent.run(
        env.messageId, env.messageType, msg.fields.routingKey, env.aggregateId,
        env.aggregateType || null, env.aggregateVersion, env.occurredAtUtc,
        new Date().toISOString(), JSON.stringify(env)
      );
      channel.ack(msg); // ACK only after durable append (INSERT OR IGNORE dedupes replays)
    } catch (err) {
      logger.error('Archive append failed, requeueing', { err: err.message });
      setTimeout(() => channel.nack(msg, false, true), 1000);
    }
  });

  consumerReady = true;
  logger.info('Archive consumer started', { queue: QUEUES.archive.name });
}

(async () => {
  connection = await connectWithRetry(RABBITMQ_URL, logger);
  rabbitReady = true;
  await startConsumer(connection);
})();

// --- Admin API ---------------------------------------------------------------

const app = express();
app.use(express.json({ limit: '64kb' }));

// AMQP topic pattern -> RegExp ('#' = zero+ words, '*' = exactly one word).
function patternToRegex(pattern) {
  const rx = pattern.split('.').map((seg) => {
    if (seg === '#') return '(?:[^.]+(?:\\.[^.]+)*)?';
    if (seg === '*') return '[^.]+';
    return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }).join('\\.');
  return new RegExp(`^${rx.replace('(?:[^.]+(?:\\.[^.]+)*)?\\.', '(?:[^.]+\\.)*')}$`);
}

function matchesPattern(routingKey, pattern) {
  if (pattern === '#') return true;
  // Simple, adequate matcher for our patterns (prefix.# and exact keys).
  if (pattern.endsWith('.#')) return routingKey.startsWith(pattern.slice(0, -1)) || routingKey === pattern.slice(0, -2);
  if (pattern.includes('*')) return patternToRegex(pattern).test(routingKey);
  return routingKey === pattern;
}

// POST /admin/replay {bindingPatterns?: string[], aggregateId?, fromUtc?}
// Republishes matching archived envelopes (original messageId, x-replay header),
// per-aggregate version order. Consumers dedupe — replay is platform-safe.
app.post('/admin/replay', async (req, res) => {
  if (!rabbitReady) return res.status(503).json({ error: 'RabbitMQ unavailable' });
  const patterns = req.body.bindingPatterns && req.body.bindingPatterns.length ? req.body.bindingPatterns : ['#'];
  const { aggregateId, fromUtc } = req.body;

  try {
    let rows = db.prepare(
      `SELECT routing_key, envelope_json, message_id FROM archived_events
       ${aggregateId ? 'WHERE aggregate_id=@aggregateId' : ''}
       ORDER BY aggregate_id ASC, aggregate_version ASC`
    ).all(aggregateId ? { aggregateId } : {});

    rows = rows.filter((r) => patterns.some((p) => matchesPattern(r.routing_key, p)));
    if (fromUtc) rows = rows.filter((r) => JSON.parse(r.envelope_json).occurredAtUtc >= fromUtc);

    if (!publishChannel) {
      publishChannel = await connection.createConfirmChannel();
      await assertTopology(publishChannel);
      publishChannel.on('close', () => { publishChannel = null; });
    }

    let published = 0;
    for (const row of rows) {
      const env = JSON.parse(row.envelope_json);
      await new Promise((resolve, reject) => {
        publishChannel.publish(
          EXCHANGES.events, row.routing_key, Buffer.from(row.envelope_json),
          { persistent: true, messageId: env.messageId, contentType: 'application/json',
            headers: { 'x-replay': true, messageType: env.messageType } },
          (err) => (err ? reject(err) : resolve())
        );
      });
      published += 1;
    }

    logger.info('Replay complete', { patterns, aggregateId: aggregateId || null, published });
    res.json({ status: 'REPLAYED', patterns, published });
  } catch (err) {
    logger.error('Replay failed', { err: err.message });
    res.status(500).json({ error: err.message });
  }
});

app.get('/admin/stats', (req, res) => {
  const total = db.prepare('SELECT COUNT(*) AS c FROM archived_events').get().c;
  const byType = db.prepare(
    'SELECT message_type, COUNT(*) AS c FROM archived_events GROUP BY message_type ORDER BY c DESC'
  ).all();
  const latest = db.prepare('SELECT archived_at_utc FROM archived_events ORDER BY archived_at_utc DESC LIMIT 1').get();
  res.json({ totalEvents: total, byType, latestAtUtc: latest ? latest.archived_at_utc : null });
});

app.get('/live', (req, res) => res.json({ status: 'alive' }));
app.get('/ready', (req, res) => {
  const ready = rabbitReady && consumerReady;
  res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'starting', rabbitmq: rabbitReady, consumer: consumerReady });
});

app.listen(PORT, () => logger.info(`Event archive service listening on ${PORT}`));
