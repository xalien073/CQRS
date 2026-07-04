// SQLite write model for Production Management (authoritative, owned solely by this service).
// Uses better-sqlite3 for synchronous, easily-composable transactions (outbox pattern).

const Database = require('better-sqlite3');

function openDatabase(dbPath) {
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS episode_production (
      production_id  TEXT PRIMARY KEY,
      anime_title    TEXT NOT NULL,
      season         INTEGER NOT NULL,
      episode        INTEGER NOT NULL,
      current_stage  TEXT NOT NULL,
      stage_state    TEXT NOT NULL,
      status         TEXT NOT NULL,
      blocker_reason TEXT,
      version        INTEGER NOT NULL,
      created_at_utc TEXT NOT NULL,
      updated_at_utc TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS domain_events (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      aggregate_id   TEXT NOT NULL,
      aggregate_type TEXT NOT NULL,
      version        INTEGER NOT NULL,
      event_type     TEXT NOT NULL,
      payload        TEXT NOT NULL,
      occurred_at_utc TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS outbox_messages (
      message_id        TEXT PRIMARY KEY,
      aggregate_id      TEXT NOT NULL,
      aggregate_type    TEXT NOT NULL,
      aggregate_version INTEGER NOT NULL,
      message_type      TEXT NOT NULL,
      routing_key       TEXT NOT NULL,
      payload           TEXT NOT NULL,
      correlation_id    TEXT,
      causation_id      TEXT,
      occurred_at_utc   TEXT NOT NULL,
      created_at_utc    TEXT NOT NULL,
      published_at_utc  TEXT,
      publish_attempts  INTEGER NOT NULL DEFAULT 0,
      next_attempt_at_utc TEXT,
      status            TEXT NOT NULL DEFAULT 'PENDING',
      last_error        TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_outbox_status ON outbox_messages(status, next_attempt_at_utc);

    CREATE TABLE IF NOT EXISTS processed_commands (
      idempotency_key TEXT PRIMARY KEY,
      production_id   TEXT NOT NULL,
      response_json   TEXT NOT NULL,
      created_at_utc  TEXT NOT NULL
    );
  `);

  return db;
}

module.exports = { openDatabase };
