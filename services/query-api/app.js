const express = require('express');
const cors = require('cors');
const winston = require('winston');
const { MongoClient } = require('mongodb');

const PORT = process.env.PORT || 3000;
const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017';
const MONGO_DB = process.env.MONGO_DB || 'nebulynx_read';

const logger = winston.createLogger({
  level: 'info',
  defaultMeta: { service: 'query-api' },
  format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
  transports: [new winston.transports.Console()],
});

const app = express();
app.use(cors());

let dashboard = null;
let mongoReady = false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function connectMongo() {
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      const client = new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 3000 });
      await client.connect();
      await client.db(MONGO_DB).command({ ping: 1 });
      dashboard = client.db(MONGO_DB).collection('episode_production_dashboard');
      mongoReady = true;
      logger.info('Connected to MongoDB read model', { db: MONGO_DB });
      return;
    } catch (err) {
      logger.warn('MongoDB unavailable, retrying in 2s', { err: err.message });
      await sleep(2000);
    }
  }
}
connectMongo();

const clampInt = (v, def, min, max) => {
  const n = parseInt(v, 10);
  if (Number.isNaN(n)) return def;
  return Math.min(max, Math.max(min, n));
};

function asleep(res) {
  return res.status(503).json({ error: 'Read model unavailable' });
}

// GET /api/productions?status=&page=&pageSize=
app.get('/api/productions', async (req, res) => {
  if (!mongoReady) return asleep(res);
  const page = clampInt(req.query.page, 1, 1, 100000);
  const pageSize = clampInt(req.query.pageSize, 20, 1, 100); // prevent unbounded queries
  const filter = {};
  if (req.query.status) filter.status = String(req.query.status).toUpperCase();

  const [items, total] = await Promise.all([
    dashboard.find(filter).sort({ lastUpdatedAtUtc: -1 }).skip((page - 1) * pageSize).limit(pageSize).toArray(),
    dashboard.countDocuments(filter),
  ]);
  res.json({ page, pageSize, total, items });
});

// GET /api/productions/at-risk  (blocked productions)
app.get('/api/productions/at-risk', async (req, res) => {
  if (!mongoReady) return asleep(res);
  const items = await dashboard.find({ status: 'BLOCKED' }).sort({ lastUpdatedAtUtc: -1 }).limit(100).toArray();
  res.json({ total: items.length, items });
});

// GET /api/dashboards/production-summary  (precomputed-style counts)
app.get('/api/dashboards/production-summary', async (req, res) => {
  if (!mongoReady) return asleep(res);
  const [byStatus, byStage, total] = await Promise.all([
    dashboard.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]).toArray(),
    dashboard.aggregate([{ $group: { _id: '$currentStage', count: { $sum: 1 } } }]).toArray(),
    dashboard.countDocuments({}),
  ]);
  res.json({
    totalProductions: total,
    byStatus: Object.fromEntries(byStatus.map((r) => [r._id, r.count])),
    byStage: Object.fromEntries(byStage.map((r) => [r._id, r.count])),
  });
});

// GET /api/productions/:id?minVersion=N  (read-your-own-writes via bounded polling)
app.get('/api/productions/:id', async (req, res) => {
  if (!mongoReady) return asleep(res);
  const minVersion = req.query.minVersion ? parseInt(req.query.minVersion, 10) : null;
  const deadline = Date.now() + 3000; // bounded, no arbitrary long sleeps

  // eslint-disable-next-line no-constant-condition
  while (true) {
    const doc = await dashboard.findOne({ _id: req.params.id });
    if (doc && (minVersion === null || doc.projectionVersion >= minVersion)) {
      return res.json(doc);
    }
    if (minVersion === null) {
      return res.status(404).json({ error: 'Projection not found yet (eventual consistency)' });
    }
    if (Date.now() >= deadline) {
      return res.status(202).json({
        status: 'PROJECTION_NOT_READY',
        productionId: req.params.id,
        currentProjectionVersion: doc ? doc.projectionVersion : null,
        requestedMinVersion: minVersion,
      });
    }
    await sleep(150);
  }
});

app.get('/live', (req, res) => res.json({ status: 'alive' }));
app.get('/ready', (req, res) =>
  res.status(mongoReady ? 200 : 503).json({ status: mongoReady ? 'ready' : 'starting', mongo: mongoReady })
);

app.listen(PORT, () => logger.info(`Query API listening on ${PORT}`));
