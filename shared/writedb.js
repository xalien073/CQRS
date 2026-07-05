// Common write-model SQLite bootstrap for command services.
// Creates the outbox / domain-event / idempotency / consumer-inbox tables that every
// write-side service needs, plus the service's own aggregate DDL. One DB per service.

const Database = require('better-sqlite3');

function openWriteDatabase(dbPath, { aggregateDDL = '' } = {}) {
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    ${aggregateDDL}

    CREATE TABLE IF NOT EXISTS domain_events (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      aggregate_id    TEXT NOT NULL,
      aggregate_type  TEXT NOT NULL,
      version         INTEGER NOT NULL,
      event_type      TEXT NOT NULL,
      payload         TEXT NOT NULL,
      occurred_at_utc TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS outbox_messages (
      message_id        TEXT PRIMARY KEY,
      aggregate_id      TEXT NOT NULL,
      aggregate_type    TEXT NOT NULL,
      aggregate_version INTEGER NOT NULL,
      message_type      TEXT NOT NULL,
      routing_key       TEXT NOT NULL,
      exchange          TEXT,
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
      aggregate_id    TEXT NOT NULL,
      response_json   TEXT NOT NULL,
      created_at_utc  TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS consumer_inbox (
      consumer_name   TEXT NOT NULL,
      message_id      TEXT NOT NULL,
      message_type    TEXT NOT NULL,
      received_at_utc TEXT NOT NULL,
      processed_at_utc TEXT,
      status          TEXT NOT NULL DEFAULT 'PROCESSED',
      attempt_count   INTEGER NOT NULL DEFAULT 1,
      last_error      TEXT,
      PRIMARY KEY (consumer_name, message_id)
    );
  `);

  return db;
}

module.exports = { openWriteDatabase };
