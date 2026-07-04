const express = require('express');
const winston = require('winston');
const { MongoClient } = require('mongodb');

const { connectWithRetry, assertBaseTopology, sleep } = require('./shared/amqp');
const { PROJECTION_QUEUE } = require('./shared/topology');
const { isValidEnvelope } = require('./shared/envelope');

const PORT = process.env.PORT || 3000;
const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017';
const MONGO_DB = process.env.MONGO_DB || 'nebulynx_read';
const RABBITMQ_URL = process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672';
const CONSUMER_NAME = 'projection.production';

// Read-model ordering (owned by the read side; not a shared domain model).
const STAGES = [
  'PLANNED', 'SCRIPTING', 'STORYBOARDING', 'KEY_ANIMATION', 'IN_BETWEEN_ANIMATION',
  'COLORING', 'COMPOSITING', 'VOICE_RECORDING', 'EDITING', 'QUALITY_CONTROL',
  'DELIVERY_READY', 'COMPLETED',
];

const logger = winston.createLogger({
  level: 'info',
  defaultMeta: { service: 'projection-service' },
  format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
  transports: [new winston.transports.Console()],
});

let mongoReady = false;
let consumerReady = false;
let dashboard;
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
      dashboard = dbase.collection('episode_production_dashboard');
      failures = dbase.collection('projection_failures');
      checkpoints = dbase.collection('projection_checkpoints');
      mongoReady = true;
      logger.info('Connected to MongoDB read model', { db: MONGO_DB });
      return;
    } catch (err) {
      logger.warn('MongoDB unavailable, retrying in 2s', { err: err.message });
      await sleep(2000);
    }
  }
}

// Shape the purpose-built dashboard document from a state snapshot payload.
function toDashboardDoc(env) {
  const s = env.payload;
  const stageIndex = STAGES.indexOf(s.currentStage);
  const completedStages = s.stageState === 'COMPLETED' ? stageIndex : Math.max(0, stageIndex - 1);
  return {
    animeTitle: s.animeTitle,
    season: s.season,
    episode: s.episode,
    currentStage: s.currentStage,
    stageState: s.stageState,
    status: s.status,
    blockerReason: s.blockerReason || null,
    atRisk: s.status === 'BLOCKED',
    stageIndex,
    totalStages: STAGES.length - 1,
    progressPercent: Math.round((completedStages / (STAGES.length - 1)) * 100),
    projectionVersion: env.aggregateVersion,
    lastEventType: env.messageType,
    correlationId: env.correlationId,
    lastUpdatedAtUtc: new Date().toISOString(),
  };
}

// Idempotent, version-checked projection (spec section 11). Snapshot payloads mean a newer
// version fully supersedes older ones, so applying any strictly-newer event is safe and
// tolerant of gaps; we still record gaps for observability.
async function project(env) {
  const id = env.aggregateId;
  const incoming = env.aggregateVersion;

  const existing = await dashboard.findOne({ _id: id }, { projection: { projectionVersion: 1 } });
  const stored = existing ? existing.projectionVersion : 0;

  if (incoming <= stored) {
    logger.info('Duplicate/stale event ignored', { id, incoming, stored, type: env.messageType });
    return 'stale';
  }

  if (incoming > stored + 1) {
    await failures.insertOne({
      kind: 'PROJECTION_GAP', aggregateId: id, expectedVersion: stored + 1,
      receivedVersion: incoming, messageId: env.messageId, at: new Date().toISOString(),
    });
    logger.warn('Projection gap recorded (snapshot applied anyway)', { id, expected: stored + 1, received: incoming });
  }

  // Atomic conditional update — only advances if still strictly newer. Upsert on first event.
  try {
    await dashboard.updateOne(
      { _id: id, projectionVersion: { $lt: incoming } },
      { $set: toDashboardDoc(env) },
      { upsert: true }
    );
  } catch (err) {
    if (err.code === 11000) {
      logger.info('Concurrent newer projection won; treating as stale', { id, incoming });
      return 'stale';
    }
    throw err;
  }

  await checkpoints.updateOne(
    { _id: CONSUMER_NAME },
    { $set: { lastMessageId: env.messageId, lastAggregateId: id, lastVersion: incoming, at: new Date().toISOString() } },
    { upsert: true }
  );
  logger.info('Projection applied', { id, version: incoming, type: env.messageType });
  return 'applied';
}

async function startConsumer(conn) {
  const channel = await conn.createChannel();
  await assertBaseTopology(channel);
  await channel.prefetch(10);

  channel.consume(PROJECTION_QUEUE, async (msg) => {
    if (!msg) return;
    let env;
    try {
      env = JSON.parse(msg.content.toString());
    } catch (err) {
      logger.error('Malformed message -> dropping', { err: err.message });
      await failures.insertOne({ kind: 'MALFORMED', raw: msg.content.toString().slice(0, 500), at: new Date().toISOString() }).catch(() => {});
      return channel.ack(msg); // no DLQ in the foundation; drop poison message safely
    }

    if (!isValidEnvelope(env)) {
      logger.error('Invalid envelope -> dropping', { messageId: env && env.messageId });
      await failures.insertOne({ kind: 'INVALID_ENVELOPE', env, at: new Date().toISOString() }).catch(() => {});
      return channel.ack(msg);
    }

    try {
      await project(env);
      channel.ack(msg); // ACK only after durable processing
    } catch (err) {
      // Transient (e.g. Mongo hiccup): do not ACK. Brief pause then requeue for retry.
      logger.error('Projection failed, requeueing', { messageId: env.messageId, err: err.message });
      await sleep(1000);
      channel.nack(msg, false, true);
    }
  });

  consumerReady = true;
  logger.info('Projection consumer started', { queue: PROJECTION_QUEUE });
}

(async () => {
  await connectMongo();
  const conn = await connectWithRetry(RABBITMQ_URL, logger);
  await startConsumer(conn);
})();

const app = express();
app.get('/live', (req, res) => res.json({ status: 'alive' }));
app.get('/ready', (req, res) => {
  const ready = mongoReady && consumerReady;
  res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'starting', mongo: mongoReady, consumer: consumerReady });
});
app.listen(PORT, () => logger.info(`Projection service health on ${PORT}`));
