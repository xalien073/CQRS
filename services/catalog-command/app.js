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
const DB_PATH = process.env.DB_PATH || './catalog.db';
const RABBITMQ_URL = process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672';

const logger = winston.createLogger({
  level: 'info',
  defaultMeta: { service: 'catalog-command' },
  format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
  transports: [new winston.transports.Console()],
});

const app = express();
app.use(cors());
app.use(express.json({ limit: '256kb' }));

const db = openWriteDatabase(DB_PATH, {
  aggregateDDL: `
    CREATE TABLE IF NOT EXISTS anime_title (
      anime_id       TEXT PRIMARY KEY,
      state_json     TEXT NOT NULL,
      status         TEXT NOT NULL,
      version        INTEGER NOT NULL,
      created_at_utc TEXT NOT NULL,
      updated_at_utc TEXT NOT NULL
    );
  `,
});
logger.info('SQLite write model ready', { dbPath: DB_PATH });

const kit = buildCommandKit({
  db,
  logger,
  aggregateType: 'AnimeTitle',
  idOf: (state) => state.animeId,
  loadState: (id) => {
    const row = db.prepare('SELECT state_json FROM anime_title WHERE anime_id=?').get(id);
    return row ? JSON.parse(row.state_json) : null;
  },
  insertState: (state, now) => {
    db.prepare(
      `INSERT INTO anime_title (anime_id, state_json, status, version, created_at_utc, updated_at_utc)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(state.animeId, JSON.stringify(state), state.status, state.version, now, now);
  },
  updateState: (state, previousVersion, now) => {
    return db.prepare(
      `UPDATE anime_title SET state_json=?, status=?, version=?, updated_at_utc=?
       WHERE anime_id=? AND version=?`
    ).run(JSON.stringify(state), state.status, state.version, now, state.animeId, previousVersion).changes;
  },
});

let publisher = null;
let rabbitReady = false;

(async () => {
  const conn = await connectWithRetry(RABBITMQ_URL, logger);
  publisher = startOutboxPublisher({ db, connection: conn, logger, producer: 'catalog-command-service' });
  rabbitReady = true;
})();

// --- Command endpoints (business intent, not CRUD) ---------------------------

app.post('/api/anime-titles', (req, res) =>
  kit.handle(req, res, {
    create: true,
    run: () => domain.createAnimeTitle({ animeId: req.body.animeId || uuidv4(), ...req.body }),
  })
);

app.post('/api/anime-titles/:id/metadata', (req, res) =>
  kit.handle(req, res, {
    run: (state) => domain.updateAnimeMetadata(state, {
      patch: req.body, expectedVersion: req.body.expectedVersion,
    }),
  })
);

app.post('/api/anime-titles/:id/seasons', (req, res) =>
  kit.handle(req, res, {
    run: (state) => domain.createSeason(state, {
      seasonNumber: req.body.seasonNumber, cour: req.body.cour,
      plannedEpisodes: req.body.plannedEpisodes, expectedVersion: req.body.expectedVersion,
    }),
  })
);

app.post('/api/anime-titles/:id/seasons/:seasonNumber/episodes', (req, res) =>
  kit.handle(req, res, {
    run: (state) => domain.addEpisode(state, {
      seasonNumber: req.params.seasonNumber, episodeNumber: req.body.episodeNumber,
      title: req.body.title, synopsis: req.body.synopsis, expectedVersion: req.body.expectedVersion,
    }),
  })
);

app.post('/api/anime-titles/:id/seasons/:seasonNumber/episodes/:episodeNumber/rename', (req, res) =>
  kit.handle(req, res, {
    run: (state) => domain.renameEpisode(state, {
      seasonNumber: req.params.seasonNumber, episodeNumber: req.params.episodeNumber,
      title: req.body.title, expectedVersion: req.body.expectedVersion,
    }),
  })
);

app.post('/api/anime-titles/:id/cancel', (req, res) =>
  kit.handle(req, res, {
    run: (state) => domain.cancelAnimeTitle(state, {
      reason: req.body.reason, expectedVersion: req.body.expectedVersion,
    }),
  })
);

app.post('/api/anime-titles/:id/archive', (req, res) =>
  kit.handle(req, res, {
    run: (state) => domain.archiveAnimeTitle(state, { expectedVersion: req.body.expectedVersion }),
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

app.listen(PORT, () => logger.info(`Catalog command service listening on ${PORT}`));
