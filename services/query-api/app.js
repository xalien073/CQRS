// NEBULYNX Query API — MongoDB read models ONLY (never SQLite, never RabbitMQ).
// Full endpoint surface per spec1 §9: pagination clamped, filters validated,
// projection version metadata exposed, bounded-poll read-your-own-writes.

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

let mongoReady = false;
const col = {}; // collection registry
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const COLLECTIONS = [
  'anime_catalog_view', 'anime_detail_view',
  'episode_production_dashboard', 'episode_production_timeline',
  'production_risk_dashboard', 'studio_workload_dashboard',
  'localization_progress_view',
  'regional_release_calendar', 'upcoming_releases_view',
  'rights_expiration_dashboard', 'release_saga_dashboard',
  'executive_portfolio_dashboard',
];

async function connectMongo() {
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      const client = new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 3000 });
      await client.connect();
      await client.db(MONGO_DB).command({ ping: 1 });
      const dbase = client.db(MONGO_DB);
      for (const name of COLLECTIONS) col[name] = dbase.collection(name);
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

const notReady = (res) => res.status(503).json({ error: 'Read model unavailable' });

async function paged(res, collection, filter, { sort = { lastUpdatedAtUtc: -1 }, page, pageSize }) {
  const [items, total] = await Promise.all([
    collection.find(filter).sort(sort).skip((page - 1) * pageSize).limit(pageSize).toArray(),
    collection.countDocuments(filter),
  ]);
  return res.json({ page, pageSize, total, items });
}

function guard(handler) {
  return async (req, res) => {
    if (!mongoReady) return notReady(res);
    try {
      return await handler(req, res);
    } catch (err) {
      logger.error('Query failed', { path: req.path, err: err.message });
      return res.status(500).json({ error: 'Query failed' });
    }
  };
}

// ============================== ANIME CATALOG ==================================

// GET /api/anime?q=&genre=&studio=&status=&page=&pageSize=&sort=title|rating|year
app.get('/api/anime', guard(async (req, res) => {
  const page = clampInt(req.query.page, 1, 1, 100000);
  const pageSize = clampInt(req.query.pageSize, 24, 1, 100);
  const filter = {};
  if (req.query.q) filter.$or = [
    { titleEnglish: { $regex: String(req.query.q), $options: 'i' } },
    { titleJapanese: { $regex: String(req.query.q), $options: 'i' } },
  ];
  if (req.query.genre) filter.genres = String(req.query.genre);
  if (req.query.studio) filter['studio.name'] = { $regex: String(req.query.studio), $options: 'i' };
  if (req.query.status) filter.status = String(req.query.status).toUpperCase();
  const sortMap = { title: { titleEnglish: 1 }, rating: { rating: -1 }, year: { premiereYear: -1 } };
  const sort = sortMap[req.query.sort] || { titleEnglish: 1 };
  return paged(res, col.anime_catalog_view, filter, { sort, page, pageSize });
}));

// Rollups computed from the cross-context detail doc (cheap at per-anime scale).
function detailRollups(doc) {
  const productions = Object.values(doc.productions || {});
  const localizations = Object.values(doc.localizations || {});
  const releases = Object.values(doc.releases || {});
  const byLang = {};
  for (const l of localizations) {
    const key = l.language;
    byLang[key] = byLang[key] || { total: 0, approved: 0 };
    byLang[key].total += 1;
    if (l.state === 'APPROVED') byLang[key].approved += 1;
  }
  const localization = Object.fromEntries(Object.entries(byLang).map(([lang, s]) => [
    lang, { ...s, completionPercentage: s.total ? Math.round((s.approved / s.total) * 100) : 0 },
  ]));
  return {
    production: {
      totalEpisodesInProduction: productions.length,
      activeEpisodes: productions.filter((p) => p.status === 'ACTIVE').length,
      blockedEpisodes: productions.filter((p) => p.status === 'BLOCKED').length,
      completedEpisodes: productions.filter((p) => p.status === 'COMPLETED').length,
      averageCompletionPercentage: productions.length
        ? Math.round(productions.reduce((n, p) => n + (p.progressPercent || 0), 0) / productions.length)
        : 0,
    },
    localization,
    upcomingReleases: releases
      .filter((r) => r.status === 'APPROVED' && new Date(r.scheduledAtUtc) > new Date())
      .sort((a, b) => a.scheduledAtUtc.localeCompare(b.scheduledAtUtc))
      .slice(0, 10),
  };
}

// GET /api/anime/:id?minVersion=N  (minVersion checked against the catalog stream)
app.get('/api/anime/:id', guard(async (req, res) => {
  const minVersion = req.query.minVersion ? parseInt(req.query.minVersion, 10) : null;
  const deadline = Date.now() + 3000;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const doc = await col.anime_detail_view.findOne({ _id: req.params.id });
    const catalogVersion = doc && doc.versions ? doc.versions.catalog || 0 : 0;
    if (doc && doc.catalog && (minVersion === null || catalogVersion >= minVersion)) {
      return res.json({ ...doc, rollups: detailRollups(doc), projectionVersion: catalogVersion });
    }
    if (minVersion === null) return res.status(404).json({ error: 'Projection not found yet (eventual consistency)' });
    if (Date.now() >= deadline) {
      return res.status(202).json({
        status: 'PROJECTION_NOT_READY', animeId: req.params.id,
        currentProjectionVersion: catalogVersion, requestedMinVersion: minVersion,
      });
    }
    await sleep(150);
  }
}));

app.get('/api/anime/:id/production', guard(async (req, res) => {
  const doc = await col.anime_detail_view.findOne({ _id: req.params.id }, { projection: { productions: 1, versions: 1 } });
  if (!doc) return res.status(404).json({ error: 'Not found' });
  res.json({ animeId: req.params.id, items: Object.values(doc.productions || {}) });
}));

app.get('/api/anime/:id/localization', guard(async (req, res) => {
  const doc = await col.anime_detail_view.findOne({ _id: req.params.id }, { projection: { localizations: 1 } });
  if (!doc) return res.status(404).json({ error: 'Not found' });
  const items = Object.values(doc.localizations || {});
  res.json({ animeId: req.params.id, items, rollups: detailRollups({ localizations: doc.localizations }).localization });
}));

// ============================== PRODUCTIONS ====================================

app.get('/api/productions', guard(async (req, res) => {
  const page = clampInt(req.query.page, 1, 1, 100000);
  const pageSize = clampInt(req.query.pageSize, 20, 1, 100);
  const filter = {};
  if (req.query.status) filter.status = String(req.query.status).toUpperCase();
  if (req.query.stage) filter.currentStage = String(req.query.stage).toUpperCase();
  if (req.query.animeId) filter.animeId = String(req.query.animeId);
  if (req.query.studioId) filter.studioId = String(req.query.studioId);
  return paged(res, col.episode_production_dashboard, filter, { page, pageSize });
}));

app.get('/api/productions/at-risk', guard(async (req, res) => {
  const items = await col.production_risk_dashboard.find({ atRisk: true }).sort({ lastUpdatedAtUtc: -1 }).limit(100).toArray();
  res.json({ total: items.length, items });
}));

app.get('/api/productions/blocked', guard(async (req, res) => {
  const items = await col.episode_production_dashboard.find({ status: 'BLOCKED' }).sort({ lastUpdatedAtUtc: -1 }).limit(100).toArray();
  res.json({ total: items.length, items });
}));

// GET /api/productions/:id?minVersion=N  (read-your-own-writes via bounded polling)
app.get('/api/productions/:id', guard(async (req, res) => {
  const minVersion = req.query.minVersion ? parseInt(req.query.minVersion, 10) : null;
  const deadline = Date.now() + 3000; // bounded, no arbitrary long sleeps
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const doc = await col.episode_production_dashboard.findOne({ _id: req.params.id });
    if (doc && (minVersion === null || doc.projectionVersion >= minVersion)) return res.json(doc);
    if (minVersion === null) return res.status(404).json({ error: 'Projection not found yet (eventual consistency)' });
    if (Date.now() >= deadline) {
      return res.status(202).json({
        status: 'PROJECTION_NOT_READY', productionId: req.params.id,
        currentProjectionVersion: doc ? doc.projectionVersion : null, requestedMinVersion: minVersion,
      });
    }
    await sleep(150);
  }
}));

app.get('/api/productions/:id/timeline', guard(async (req, res) => {
  const doc = await col.episode_production_timeline.findOne({ _id: req.params.id });
  if (!doc) return res.status(404).json({ error: 'Timeline not found yet' });
  doc.entries = (doc.entries || []).sort((a, b) => a.version - b.version);
  res.json(doc);
}));

// ============================== STUDIOS ========================================

app.get('/api/studios', guard(async (req, res) => {
  const items = await col.studio_workload_dashboard.find({}).sort({ total: -1 }).limit(100).toArray();
  res.json({ total: items.length, items });
}));

app.get('/api/studios/:id/workload', guard(async (req, res) => {
  const doc = await col.studio_workload_dashboard.findOne({ _id: req.params.id });
  if (!doc) return res.status(404).json({ error: 'Studio not found' });
  res.json(doc);
}));

// ============================== LOCALIZATIONS ==================================

app.get('/api/localizations', guard(async (req, res) => {
  const page = clampInt(req.query.page, 1, 1, 100000);
  const pageSize = clampInt(req.query.pageSize, 20, 1, 100);
  const filter = {};
  if (req.query.state) filter.state = String(req.query.state).toUpperCase();
  if (req.query.language) filter.language = String(req.query.language);
  if (req.query.territory) filter.territory = String(req.query.territory).toUpperCase();
  if (req.query.animeId) filter.animeId = String(req.query.animeId);
  if (req.query.type) filter.type = String(req.query.type).toUpperCase();
  return paged(res, col.localization_progress_view, filter, { page, pageSize });
}));

app.get('/api/localizations/pending-qc', guard(async (req, res) => {
  const items = await col.localization_progress_view.find({ state: 'LOCALIZATION_QC' })
    .sort({ lastUpdatedAtUtc: -1 }).limit(100).toArray();
  res.json({ total: items.length, items });
}));

// ============================== RELEASES =======================================

app.get('/api/releases/upcoming', guard(async (req, res) => {
  const items = await col.upcoming_releases_view.find({ scheduledAtUtc: { $gte: new Date().toISOString() } })
    .sort({ scheduledAtUtc: 1 }).limit(100).toArray();
  res.json({ total: items.length, items });
}));

// GET /api/releases/calendar?month=YYYY-MM
app.get('/api/releases/calendar', guard(async (req, res) => {
  const month = req.query.month && /^\d{4}-\d{2}$/.test(req.query.month)
    ? req.query.month
    : new Date().toISOString().slice(0, 7);
  const items = await col.regional_release_calendar
    .find({ scheduledAtUtc: { $gte: `${month}-01`, $lt: `${month}-32` } })
    .sort({ scheduledAtUtc: 1 }).limit(500).toArray();
  res.json({ month, total: items.length, items });
}));

app.get('/api/releases/:releaseRequestId/status', guard(async (req, res) => {
  const doc = await col.release_saga_dashboard.findOne({ releaseRequestId: req.params.releaseRequestId });
  if (!doc) return res.status(404).json({ error: 'Release request not found yet' });
  res.json(doc);
}));

// ============================== RIGHTS =========================================

app.get('/api/rights', guard(async (req, res) => {
  const page = clampInt(req.query.page, 1, 1, 100000);
  const pageSize = clampInt(req.query.pageSize, 20, 1, 100);
  const filter = {};
  if (req.query.status) filter.status = String(req.query.status).toUpperCase();
  if (req.query.territory) filter.territory = String(req.query.territory).toUpperCase();
  if (req.query.animeId) filter.animeId = String(req.query.animeId);
  return paged(res, col.rights_expiration_dashboard, filter, { page, pageSize, sort: { windowEndUtc: 1 } });
}));

// GET /api/rights/expiring?withinDays=90
app.get('/api/rights/expiring', guard(async (req, res) => {
  const withinDays = clampInt(req.query.withinDays, 90, 1, 3650);
  const cutoff = new Date(Date.now() + withinDays * 86400000).toISOString();
  const items = await col.rights_expiration_dashboard
    .find({ status: 'ACTIVE', windowEndUtc: { $lte: cutoff } })
    .sort({ windowEndUtc: 1 }).limit(200).toArray();
  res.json({ withinDays, total: items.length, items });
}));

// ============================== SAGAS ==========================================

app.get('/api/sagas/releases/active', guard(async (req, res) => {
  const items = await col.release_saga_dashboard.find({ sagaStatus: { $in: ['STARTED', 'IN_PROGRESS'] } })
    .sort({ lastUpdatedAtUtc: -1 }).limit(100).toArray();
  res.json({ total: items.length, items });
}));

app.get('/api/sagas/releases/failed', guard(async (req, res) => {
  const items = await col.release_saga_dashboard.find({ sagaStatus: { $in: ['REJECTED', 'TIMED_OUT'] } })
    .sort({ lastUpdatedAtUtc: -1 }).limit(100).toArray();
  res.json({ total: items.length, items });
}));

// GET /api/sagas/releases (all, for dashboards)
app.get('/api/sagas/releases', guard(async (req, res) => {
  const items = await col.release_saga_dashboard.find({}).sort({ lastUpdatedAtUtc: -1 }).limit(200).toArray();
  res.json({ total: items.length, items });
}));

// ============================== DASHBOARDS =====================================

app.get('/api/dashboards/executive', guard(async (req, res) => {
  const doc = await col.executive_portfolio_dashboard.findOne({ _id: 'portfolio' });
  if (!doc) return res.status(404).json({ error: 'Executive dashboard not built yet' });
  res.json(doc);
}));

app.get('/api/dashboards/production-summary', guard(async (req, res) => {
  const dashboard = col.episode_production_dashboard;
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
}));

// ============================== HEALTH =========================================

app.get('/live', (req, res) => res.json({ status: 'alive' }));
app.get('/ready', (req, res) =>
  res.status(mongoReady ? 200 : 503).json({ status: mongoReady ? 'ready' : 'starting', mongo: mongoReady })
);

app.listen(PORT, () => logger.info(`Query API listening on ${PORT}`));
