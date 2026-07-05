// Outbox Publisher — background worker (shared building block, spec1 §2.2/§2.6).
// Polls PENDING outbox rows, publishes with publisher confirms, marks PUBLISHED.
// Survives a crash between publish and mark-published => at-least-once delivery.
// Nothing else in a service may publish to RabbitMQ.

const { createEnvelope } = require('./envelope');
const { EXCHANGES } = require('./topology');
const { assertTopology } = require('./amqp');

function startOutboxPublisher({ db, connection, logger, producer, batchSize = 20, pollIntervalMs = 750 }) {
  let channel = null;
  let running = true;

  const claim = db.transaction((ids) => {
    const stmt = db.prepare(
      `UPDATE outbox_messages SET status='PUBLISHING' WHERE message_id=? AND status='PENDING'`
    );
    ids.forEach((id) => stmt.run(id));
  });

  async function ensureChannel() {
    if (channel) return channel;
    channel = await connection.createConfirmChannel();
    await assertTopology(channel);
    channel.on('close', () => { channel = null; });
    channel.on('error', (err) => { logger.error('Outbox channel error', { err: err.message }); channel = null; });
    return channel;
  }

  async function publishRow(ch, row) {
    const envelope = createEnvelope({
      messageId: row.message_id,
      messageType: row.message_type,
      aggregateId: row.aggregate_id,
      aggregateType: row.aggregate_type,
      aggregateVersion: row.aggregate_version,
      occurredAtUtc: row.occurred_at_utc,
      correlationId: row.correlation_id,
      causationId: row.causation_id,
      producer,
      payload: JSON.parse(row.payload),
    });

    await new Promise((resolve, reject) => {
      ch.publish(
        row.exchange || EXCHANGES.events,
        row.routing_key,
        Buffer.from(JSON.stringify(envelope)),
        { persistent: true, messageId: row.message_id, contentType: 'application/json',
          headers: { correlationId: envelope.correlationId, messageType: envelope.messageType } },
        (err) => (err ? reject(err) : resolve())
      );
    });
  }

  async function tick() {
    if (!running) return;
    let rows = [];
    try {
      rows = db
        .prepare(
          `SELECT * FROM outbox_messages
           WHERE status='PENDING' AND (next_attempt_at_utc IS NULL OR next_attempt_at_utc <= ?)
           ORDER BY created_at_utc ASC, rowid ASC LIMIT ?`
        )
        .all(new Date().toISOString(), batchSize);

      if (rows.length) {
        const ch = await ensureChannel();
        claim(rows.map((r) => r.message_id));

        for (const row of rows) {
          try {
            await publishRow(ch, row);
            db.prepare(
              `UPDATE outbox_messages SET status='PUBLISHED', published_at_utc=? WHERE message_id=?`
            ).run(new Date().toISOString(), row.message_id);
            logger.info('Outbox published', { messageId: row.message_id, type: row.message_type });
          } catch (err) {
            const attempts = row.publish_attempts + 1;
            const backoffMs = Math.min(60000, 1000 * 2 ** attempts);
            const nextAt = new Date(Date.now() + backoffMs).toISOString();
            const status = attempts >= 10 ? 'FAILED' : 'PENDING';
            db.prepare(
              `UPDATE outbox_messages SET status=?, publish_attempts=?, next_attempt_at_utc=?, last_error=? WHERE message_id=?`
            ).run(status, attempts, nextAt, String(err.message), row.message_id);
            logger.error('Outbox publish failed', { messageId: row.message_id, attempts, err: err.message });
          }
        }
      }
    } catch (err) {
      logger.error('Outbox tick error', { err: err.message });
      // Release any rows we optimistically claimed but couldn't publish (channel failure).
      if (rows.length) {
        db.prepare(`UPDATE outbox_messages SET status='PENDING' WHERE status='PUBLISHING'`).run();
      }
    } finally {
      if (running) setTimeout(tick, pollIntervalMs);
    }
  }

  // On startup, reclaim any rows stuck in PUBLISHING from a previous crash.
  db.prepare(`UPDATE outbox_messages SET status='PENDING' WHERE status='PUBLISHING'`).run();
  setTimeout(tick, pollIntervalMs);

  return {
    stop() { running = false; },
    isHealthy() { return channel !== null; },
    pendingCount() {
      return db.prepare(`SELECT COUNT(*) AS c FROM outbox_messages WHERE status='PENDING'`).get().c;
    },
  };
}

module.exports = { startOutboxPublisher };
