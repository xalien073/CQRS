// NEBULYNX Projection Service — the ONLY MongoDB writer.
// One consumer per context queue; each applies integration-event snapshots to
// purpose-built read models with version-guarded idempotency (spec1 §2.7).

const express = require('express');
const winston = require('winston');
const { MongoClient } = require('mongodb');

const { connectWithRetry, assertTopology, sleep } = require('./shared/amqp');
const { isValidEnvelope } = require('./shared/envelope');

const PORT = process.env.PORT || 3000;
const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017';
const MONGO_DB = process.env.MONGO_DB || 'nebulynx_read';
const RABBITMQ_URL = process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672';
const ARCHIVE_URL = process.env.ARCHIVE_URL || 'http://event-archive-service:3000';

const logger = winston.createLogger({
  level: 'info',
  defaultMeta: { service: 'projection-service' },
  format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
  transports: [new winston.transports.Console()],
});

const COLLECTION_NAMES = [
  'anime_catalog_view',
  'anime_detail_view',
  'episode_production_dashboard',
  'episode_production_timeline',
  'production_risk_dashboard',
  'studio_workload_dashboard',
  'localization_progress_view',
  'regional_release_calendar',
  'upcoming_releases_view',
  'rights_expiration_dashboard',
  'release_saga_dashboard',
  'executive_portfolio_dashboard',
  'projection_checkpoints',
  'projection_failures',
];

// Which collections a rebuild of each consumer's stream repopulates (admin API).
const CONSUMER_MODULES = [
  require('./consumers/catalog'),
  require('./consumers/production'),
  require('./consumers/localization'),
  require('./consumers/rights'),
  require('./consumers/release'),
  require('./consumers/executive'),
];

// Which archived streams repopulate each collection (admin rebuild).
const REBUILD_PATTERNS = {
  anime_catalog_view: ['catalog.#'],
  anime_detail_view: ['#'],
  episode_production_dashboard: ['production.#'],
  episode_production_timeline: ['production.#'],
  production_risk_dashboard: ['production.#'],
  studio_workload_dashboard: ['production.#'],
  localization_progress_view: ['localization.#'],
  rights_expiration_dashboard: ['rights.#'],
  regional_release_calendar: ['release.#'],
  upcoming_releases_view: ['release.#'],
  release_saga_dashboard: ['release.#'],
  executive_portfolio_dashboard: ['#'],
};

let mongoReady = false;
let consumersReady = false;
const collections = {};
let failures;
let checkpoints;

async function connectMongo() {
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      const client = new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 3000 });
      await client.connect();
      await client.db(MONGO_DB).command({ ping: 1 });
      const dbase = client.db(MONGO_DB);
      for (const name of COLLECTION_NAMES) collections[name] = dbase.collection(name);
      failures = collections.projection_failures;
      checkpoints = collections.projection_checkpoints;
      mongoReady = true;
      logger.info('Connected to MongoDB read model', { db: MONGO_DB });
      return;
    } catch (err) {
      logger.warn('MongoDB unavailable, retrying in 2s', { err: err.message });
      await sleep(2000);
    }
  }
}

// Generic consumer runner: parse -> validate -> handle -> checkpoint -> ACK.
// Transient failures NACK+requeue; poison messages are recorded and ACKed (no DLQ in scope).
async function startConsumer(conn, mod) {
  const channel = await conn.createChannel();
  await assertTopology(channel);
  await channel.prefetch(10);

  // Serialize message handling per consumer: amqplib fires the callback without awaiting
  // it, so without this chain up to `prefetch` handlers run concurrently and events can
  // apply out of order (snapshot guards mask it on dashboards but drop timeline appends).
  let chain = Promise.resolve();

  channel.consume(mod.queue, (msg) => {
    chain = chain.then(() => handleMessage(msg)).catch(() => {});
  });

  async function handleMessage(msg) {
    if (!msg) return;
    let env;
    try {
      env = JSON.parse(msg.content.toString());
    } catch (err) {
      logger.error('Malformed message -> dropping', { queue: mod.queue, err: err.message });
      await failures.insertOne({ kind: 'MALFORMED', consumer: mod.consumerName, raw: msg.content.toString().slice(0, 500), at: new Date().toISOString() }).catch(() => {});
      return channel.ack(msg);
    }

    if (!isValidEnvelope(env)) {
      logger.error('Invalid envelope -> dropping', { queue: mod.queue, messageId: env && env.messageId });
      await failures.insertOne({ kind: 'INVALID_ENVELOPE', consumer: mod.consumerName, env, at: new Date().toISOString() }).catch(() => {});
      return channel.ack(msg);
    }

    try {
      await mod.handle(env, { collections, failures, checkpoints, logger });
      await checkpoints.updateOne(
        { _id: mod.consumerName },
        { $set: { lastMessageId: env.messageId, lastMessageType: env.messageType, lastAggregateId: env.aggregateId, lastVersion: env.aggregateVersion, at: new Date().toISOString() } },
        { upsert: true }
      );
      channel.ack(msg); // ACK only after durable processing
      logger.info('Projection applied', { consumer: mod.consumerName, id: env.aggregateId, version: env.aggregateVersion, type: env.messageType });
    } catch (err) {
      logger.error('Projection failed, requeueing', { consumer: mod.consumerName, messageId: env.messageId, err: err.message });
      await sleep(1000);
      channel.nack(msg, false, true);
    }
  }

  logger.info('Projection consumer started', { queue: mod.queue });
}

(async () => {
  await connectMongo();
  const conn = await connectWithRetry(RABBITMQ_URL, logger);
  for (const mod of CONSUMER_MODULES) {
    await startConsumer(conn, mod);
  }
  consumersReady = true;
})();

// --- Health + admin ------------------------------------------------------------

const app = express();
app.use(express.json({ limit: '64kb' }));

app.get('/live', (req, res) => res.json({ status: 'alive' }));
app.get('/ready', (req, res) => {
  const ready = mongoReady && consumersReady;
  res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'starting', mongo: mongoReady, consumer: consumersReady });
});

// Rebuild a projection: drop the collection, reset its checkpoints, then ask the
// archive to replay the relevant streams. Version guards + inboxes make the replay
// safe for every OTHER consumer that also sees the republished events (spec1 §7).
app.post('/admin/projections/:collection/rebuild', async (req, res) => {
  const name = req.params.collection;
  if (!REBUILD_PATTERNS[name]) {
    return res.status(404).json({ error: `Unknown rebuildable collection: ${name}`, rebuildable: Object.keys(REBUILD_PATTERNS) });
  }
  if (!mongoReady) return res.status(503).json({ error: 'Mongo unavailable' });
  try {
    await collections[name].deleteMany({});
    // Reset gap records for the collection so post-rebuild observability starts clean.
    await failures.deleteMany({ collection: name });

    const resp = await fetch(`${ARCHIVE_URL}/admin/replay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bindingPatterns: REBUILD_PATTERNS[name] }),
    });
    const replay = await resp.json();
    if (!resp.ok) return res.status(502).json({ error: 'Archive replay failed', replay });

    logger.info('Projection rebuild triggered', { collection: name, replay });
    res.json({ status: 'REBUILDING', collection: name, patterns: REBUILD_PATTERNS[name], replay });
  } catch (err) {
    logger.error('Rebuild failed', { collection: name, err: err.message });
    res.status(500).json({ error: err.message });
  }
});

// Observability: per-consumer checkpoints + failure/gap counts (spec1 §7).
app.get('/admin/projections/status', async (req, res) => {
  try {
    const cps = await checkpoints.find({}).toArray();
    const gapCounts = await failures.aggregate([
      { $group: { _id: '$kind', count: { $sum: 1 } } },
    ]).toArray();
    const counts = {};
    for (const name of COLLECTION_NAMES) {
      counts[name] = await collections[name].estimatedDocumentCount();
    }
    res.json({ checkpoints: cps, failures: gapCounts, documentCounts: counts });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = { app, collections, COLLECTION_NAMES, checkpoints: () => checkpoints, logger, ARCHIVE_URL };

app.listen(PORT, () => logger.info(`Projection service health on ${PORT}`));
