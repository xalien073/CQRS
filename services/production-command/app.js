const express = require('express');
const cors = require('cors');
const winston = require('winston');
const { v4: uuidv4 } = require('uuid');

const { openWriteDatabase } = require('./shared/writedb');
const { startOutboxPublisher } = require('./shared/outbox');
const { buildCommandKit } = require('./shared/commandkit');
const { connectWithRetry } = require('./shared/amqp');
const domain = require('./aggregate');

const PORT = process.env.PORT || 3000;
const DB_PATH = process.env.DB_PATH || './production.db';
const RABBITMQ_URL = process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672';

const logger = winston.createLogger({
  level: 'info',
  defaultMeta: { service: 'production-command' },
  format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
  transports: [new winston.transports.Console()],
});

const app = express();
app.use(cors());
app.use(express.json({ limit: '256kb' }));

const db = openWriteDatabase(DB_PATH, {
  aggregateDDL: `
    CREATE TABLE IF NOT EXISTS episode_production (
      production_id  TEXT PRIMARY KEY,
      episode_id     TEXT,
      state_json     TEXT NOT NULL,
      status         TEXT NOT NULL,
      version        INTEGER NOT NULL,
      created_at_utc TEXT NOT NULL,
      updated_at_utc TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_production_episode ON episode_production(episode_id);
  `,
});
logger.info('SQLite write model ready', { dbPath: DB_PATH });

const kit = buildCommandKit({
  db,
  logger,
  aggregateType: 'EpisodeProduction',
  idOf: (state) => state.productionId,
  loadState: (id) => {
    const row = db.prepare('SELECT state_json FROM episode_production WHERE production_id=?').get(id);
    return row ? JSON.parse(row.state_json) : null;
  },
  insertState: (state, now) => {
    db.prepare(
      `INSERT INTO episode_production (production_id, episode_id, state_json, status, version, created_at_utc, updated_at_utc)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(state.productionId, state.episodeId, JSON.stringify(state), state.status, state.version, now, now);
  },
  updateState: (state, previousVersion, now) => {
    return db.prepare(
      `UPDATE episode_production SET episode_id=?, state_json=?, status=?, version=?, updated_at_utc=?
       WHERE production_id=? AND version=?`
    ).run(state.episodeId, JSON.stringify(state), state.status, state.version, now, state.productionId, previousVersion).changes;
  },
});

let publisher = null;
let rabbitReady = false;
let connection = null;

(async () => {
  connection = await connectWithRetry(RABBITMQ_URL, logger);
  publisher = startOutboxPublisher({ db, connection, logger, producer: 'production-command-service' });
  rabbitReady = true;
  // Release-verification consumer is attached in verification.js (Phase F).
  try {
    require('./verification').startVerificationConsumer({ db, connection, logger });
  } catch (err) {
    if (err.code !== 'MODULE_NOT_FOUND') throw err;
  }
})();

// --- Command endpoints (business intent, not CRUD) ---------------------------

app.post('/api/productions/start', (req, res) =>
  kit.handle(req, res, {
    create: true,
    run: () =>
      domain.startEpisodeProduction({
        productionId: req.body.productionId || uuidv4(),
        animeId: req.body.animeId,
        episodeId: req.body.episodeId,
        animeTitle: req.body.animeTitle,
        season: req.body.season,
        episode: req.body.episode,
      }),
  })
);

app.post('/api/productions/:id/studio', (req, res) =>
  kit.handle(req, res, {
    run: (state) => domain.assignStudio(state, {
      studioId: req.body.studioId, studioName: req.body.studioName,
      expectedVersion: req.body.expectedVersion,
    }),
  })
);

app.post('/api/productions/:id/stages/:stage/start', (req, res) =>
  kit.handle(req, res, {
    run: (state) =>
      domain.startProductionStage(state, { stage: req.params.stage, expectedVersion: req.body.expectedVersion }),
  })
);

app.post('/api/productions/:id/stages/:stage/complete', (req, res) =>
  kit.handle(req, res, {
    run: (state) =>
      domain.completeProductionStage(state, { stage: req.params.stage, expectedVersion: req.body.expectedVersion }),
  })
);

app.post('/api/productions/:id/stages/:stage/reject', (req, res) =>
  kit.handle(req, res, {
    run: (state) =>
      domain.rejectProductionStage(state, {
        stage: req.params.stage, reason: req.body.reason, expectedVersion: req.body.expectedVersion,
      }),
  })
);

app.post('/api/productions/:id/stages/:stage/reopen', (req, res) =>
  kit.handle(req, res, {
    run: (state) =>
      domain.reopenProductionStage(state, { stage: req.params.stage, expectedVersion: req.body.expectedVersion }),
  })
);

app.post('/api/productions/:id/blockers', (req, res) =>
  kit.handle(req, res, {
    run: (state) =>
      domain.reportProductionBlocker(state, { reason: req.body.reason, expectedVersion: req.body.expectedVersion }),
  })
);

app.post('/api/productions/:id/blockers/resolve', (req, res) =>
  kit.handle(req, res, {
    run: (state) => domain.resolveProductionBlocker(state, { expectedVersion: req.body.expectedVersion }),
  })
);

app.post('/api/productions/:id/delivery-ready', (req, res) =>
  kit.handle(req, res, {
    run: (state) => domain.markEpisodeDeliveryReady(state, { expectedVersion: req.body.expectedVersion }),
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
