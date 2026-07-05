const express = require('express');
const cors = require('cors');
const winston = require('winston');

const { openWriteDatabase } = require('./shared/writedb');
const { startOutboxPublisher } = require('./shared/outbox');
const { buildCommandKit } = require('./shared/commandkit');
const { connectWithRetry } = require('./shared/amqp');
const { DomainError } = require('./shared/errors');
const domain = require('./aggregate');

const PORT = process.env.PORT || 3000;
const DB_PATH = process.env.DB_PATH || './localization.db';
const RABBITMQ_URL = process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672';

const logger = winston.createLogger({
  level: 'info',
  defaultMeta: { service: 'localization-command' },
  format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
  transports: [new winston.transports.Console()],
});

const app = express();
app.use(cors());
app.use(express.json({ limit: '256kb' }));

const db = openWriteDatabase(DB_PATH, {
  aggregateDDL: `
    CREATE TABLE IF NOT EXISTS localization_job (
      job_id         TEXT PRIMARY KEY,
      episode_id     TEXT NOT NULL,
      state_json     TEXT NOT NULL,
      state          TEXT NOT NULL,
      version        INTEGER NOT NULL,
      created_at_utc TEXT NOT NULL,
      updated_at_utc TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_locjob_episode ON localization_job(episode_id);
  `,
});
logger.info('SQLite write model ready', { dbPath: DB_PATH });

const kit = buildCommandKit({
  db,
  logger,
  aggregateType: 'LocalizationJob',
  idOf: (state) => state.jobId,
  loadState: (id) => {
    const row = db.prepare('SELECT state_json FROM localization_job WHERE job_id=?').get(id);
    return row ? JSON.parse(row.state_json) : null;
  },
  insertState: (state, now) => {
    try {
      db.prepare(
        `INSERT INTO localization_job (job_id, episode_id, state_json, state, version, created_at_utc, updated_at_utc)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(state.jobId, state.episodeId, JSON.stringify(state), state.state, state.version, now, now);
    } catch (err) {
      if (String(err.message).includes('UNIQUE constraint failed')) {
        throw new DomainError(`Duplicate localization job for identity ${state.jobId}`);
      }
      throw err;
    }
  },
  updateState: (state, previousVersion, now) => {
    return db.prepare(
      `UPDATE localization_job SET state_json=?, state=?, version=?, updated_at_utc=?
       WHERE job_id=? AND version=?`
    ).run(JSON.stringify(state), state.state, state.version, now, state.jobId, previousVersion).changes;
  },
});

let publisher = null;
let rabbitReady = false;
let connection = null;

(async () => {
  connection = await connectWithRetry(RABBITMQ_URL, logger);
  publisher = startOutboxPublisher({ db, connection, logger, producer: 'localization-command-service' });
  rabbitReady = true;
  // Release-verification consumer is attached in verification.js (Phase F).
  try {
    require('./verification').startVerificationConsumer({ db, connection, logger });
  } catch (err) {
    if (err.code !== 'MODULE_NOT_FOUND') throw err;
  }
})();

// --- Command endpoints (business intent, not CRUD) ---------------------------

app.post('/api/localizations', (req, res) =>
  kit.handle(req, res, { create: true, run: () => domain.requestLocalization(req.body) })
);

const transition = (fn, pick = () => ({})) => (req, res) =>
  kit.handle(req, res, {
    id: req.params.jobId,
    run: (state) => fn(state, { ...pick(req), expectedVersion: req.body.expectedVersion }),
  });

app.post('/api/localizations/:jobId/assign-vendor', transition(domain.assignLocalizationVendor,
  (req) => ({ vendorId: req.body.vendorId, vendorName: req.body.vendorName })));
app.post('/api/localizations/:jobId/start-translation', transition(domain.startTranslation));
app.post('/api/localizations/:jobId/submit-translation', transition(domain.submitTranslation,
  (req) => ({ assetUrl: req.body.assetUrl })));
app.post('/api/localizations/:jobId/approve-translation', transition(domain.approveTranslation));
app.post('/api/localizations/:jobId/start-subtitles', transition(domain.startSubtitleProduction));
app.post('/api/localizations/:jobId/start-dub', transition(domain.startDubRecording));
app.post('/api/localizations/:jobId/submit-qc', transition(domain.submitLocalizationForQC));
app.post('/api/localizations/:jobId/reject', transition(domain.rejectLocalization,
  (req) => ({ returnTo: req.body.returnTo, reason: req.body.reason })));
app.post('/api/localizations/:jobId/approve', transition(domain.approveLocalization));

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

app.listen(PORT, () => logger.info(`Localization command service listening on ${PORT}`));
