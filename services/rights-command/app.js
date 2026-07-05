const express = require('express');
const cors = require('cors');
const winston = require('winston');
const { v4: uuidv4 } = require('uuid');

const { openWriteDatabase } = require('./shared/writedb');
const { startOutboxPublisher } = require('./shared/outbox');
const { buildCommandKit } = require('./shared/commandkit');
const { connectWithRetry } = require('./shared/amqp');
const { DomainError } = require('./shared/errors');
const domain = require('./aggregate');

const PORT = process.env.PORT || 3000;
const DB_PATH = process.env.DB_PATH || './rights.db';
const RABBITMQ_URL = process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672';

const logger = winston.createLogger({
  level: 'info',
  defaultMeta: { service: 'rights-command' },
  format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
  transports: [new winston.transports.Console()],
});

const app = express();
app.use(cors());
app.use(express.json({ limit: '256kb' }));

const db = openWriteDatabase(DB_PATH, {
  aggregateDDL: `
    CREATE TABLE IF NOT EXISTS distribution_license (
      license_id     TEXT PRIMARY KEY,
      anime_id       TEXT NOT NULL,
      territory      TEXT NOT NULL,
      channel        TEXT NOT NULL,
      exclusive      INTEGER NOT NULL,
      window_start   TEXT NOT NULL,
      window_end     TEXT NOT NULL,
      state_json     TEXT NOT NULL,
      status         TEXT NOT NULL,
      version        INTEGER NOT NULL,
      created_at_utc TEXT NOT NULL,
      updated_at_utc TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_license_scope ON distribution_license(anime_id, territory, channel);
  `,
});
logger.info('SQLite write model ready', { dbPath: DB_PATH });

// Exclusivity conflict check (spec1 §5.4): runs inside the command transaction — this
// service is the single writer of its SQLite DB, so the read is consistent.
function assertNoExclusivityConflict(candidate) {
  const overlapping = db.prepare(
    `SELECT license_id, exclusive FROM distribution_license
     WHERE anime_id=? AND territory=? AND channel=? AND status='ACTIVE' AND license_id != ?
       AND window_start < ? AND window_end > ?`
  ).all(candidate.animeId, candidate.territory, candidate.channel, candidate.licenseId,
    candidate.windowEndUtc, candidate.windowStartUtc);

  const conflict = overlapping.find((row) => candidate.exclusive || row.exclusive === 1);
  if (conflict) {
    throw new DomainError(
      `Exclusivity conflict with license ${conflict.license_id} for ${candidate.animeId}/${candidate.territory}/${candidate.channel}`
    );
  }
}

const kit = buildCommandKit({
  db,
  logger,
  aggregateType: 'DistributionLicense',
  idOf: (state) => state.licenseId,
  loadState: (id) => {
    const row = db.prepare('SELECT state_json FROM distribution_license WHERE license_id=?').get(id);
    return row ? JSON.parse(row.state_json) : null;
  },
  insertState: (state, now) => {
    assertNoExclusivityConflict(state);
    db.prepare(
      `INSERT INTO distribution_license
         (license_id, anime_id, territory, channel, exclusive, window_start, window_end,
          state_json, status, version, created_at_utc, updated_at_utc)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(state.licenseId, state.animeId, state.territory, state.channel, state.exclusive ? 1 : 0,
      state.windowStartUtc, state.windowEndUtc, JSON.stringify(state), state.status, state.version, now, now);
  },
  updateState: (state, previousVersion, now) => {
    // Re-check exclusivity when the license is (still) active — amendments/extensions
    // can widen the exclusive window into a conflict.
    if (state.status === 'ACTIVE') assertNoExclusivityConflict(state);
    return db.prepare(
      `UPDATE distribution_license SET exclusive=?, window_start=?, window_end=?, state_json=?, status=?, version=?, updated_at_utc=?
       WHERE license_id=? AND version=?`
    ).run(state.exclusive ? 1 : 0, state.windowStartUtc, state.windowEndUtc, JSON.stringify(state),
      state.status, state.version, now, state.licenseId, previousVersion).changes;
  },
});

let publisher = null;
let rabbitReady = false;
let connection = null;

(async () => {
  connection = await connectWithRetry(RABBITMQ_URL, logger);
  publisher = startOutboxPublisher({ db, connection, logger, producer: 'rights-command-service' });
  rabbitReady = true;
  // Release-verification consumer is attached in verification.js (Phase F).
  try {
    require('./verification').startVerificationConsumer({ db, connection, logger });
  } catch (err) {
    if (err.code !== 'MODULE_NOT_FOUND') throw err;
  }
})();

// --- Command endpoints (business intent, not CRUD) ---------------------------

app.post('/api/licenses', (req, res) =>
  kit.handle(req, res, {
    create: true,
    run: () => domain.registerDistributionLicense({ licenseId: req.body.licenseId || uuidv4(), ...req.body }),
  })
);

const transition = (fn, pick = () => ({})) => (req, res) =>
  kit.handle(req, res, {
    run: (state) => fn(state, { ...pick(req), expectedVersion: req.body.expectedVersion }),
  });

app.post('/api/licenses/:id/amend', transition(domain.amendDistributionLicense,
  (req) => ({ licensee: req.body.licensee, exclusive: req.body.exclusive })));
app.post('/api/licenses/:id/suspend', transition(domain.suspendDistributionLicense,
  (req) => ({ reason: req.body.reason })));
app.post('/api/licenses/:id/reinstate', transition(domain.reinstateDistributionLicense));
app.post('/api/licenses/:id/revoke', transition(domain.revokeDistributionLicense,
  (req) => ({ reason: req.body.reason })));
app.post('/api/licenses/:id/extend', transition(domain.extendLicenseWindow,
  (req) => ({ newWindowEndUtc: req.body.newWindowEndUtc })));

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

app.listen(PORT, () => logger.info(`Rights command service listening on ${PORT}`));
