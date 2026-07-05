// Generic release-verification participant (spec1 §5.5). Consumes verification
// requests from the commands exchange, decides against the service's OWN SQLite
// write model, and replies via the service's transactional outbox (at-least-once,
// idempotent through consumer_inbox + stable messageIds).

const { assertTopology } = require('./amqp');
const { ROUTING_KEYS } = require('./topology');
const { VERIFICATIONS, verificationResponsePayload } = require('./verification');
const { v4: uuidv4 } = require('uuid');

/**
 * @param kind    'production' | 'localization' | 'rights'
 * @param queue   the participant's request queue name
 * @param decide  (payload, db) => { verdict: 'VERIFIED'|'REJECTED', reason?: string }
 */
function startVerificationParticipant({ db, connection, logger, kind, queue, decide }) {
  const consumerName = queue;
  const types = VERIFICATIONS[kind];

  // Inbox + decision + response outbox row in ONE local transaction.
  const process = db.transaction((env) => {
    const inserted = db.prepare(
      `INSERT OR IGNORE INTO consumer_inbox (consumer_name, message_id, message_type, received_at_utc, processed_at_utc)
       VALUES (?, ?, ?, ?, ?)`
    ).run(consumerName, env.messageId, env.messageType, new Date().toISOString(), new Date().toISOString());
    if (inserted.changes === 0) return 'duplicate';

    const { verdict, reason } = decide(env.payload, db);
    const messageType = verdict === 'VERIFIED' ? types.successType : types.rejectedType;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO outbox_messages
         (message_id, aggregate_id, aggregate_type, aggregate_version, message_type, routing_key,
          exchange, payload, correlation_id, causation_id, occurred_at_utc, created_at_utc, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')`
    ).run(
      uuidv4(), env.payload.sagaId, 'ReleaseVerification', 1, messageType, ROUTING_KEYS[messageType],
      null, JSON.stringify(verificationResponsePayload({
        sagaId: env.payload.sagaId, releaseRequestId: env.payload.releaseRequestId, kind, verdict, reason,
      })),
      env.correlationId, env.messageId, now, now
    );
    return `${verdict}${reason ? `: ${reason}` : ''}`;
  });

  (async () => {
    const channel = await connection.createChannel();
    await assertTopology(channel);
    await channel.prefetch(5);
    channel.consume(queue, (msg) => {
      if (!msg) return;
      try {
        const env = JSON.parse(msg.content.toString());
        if (!env || !env.payload || !env.payload.sagaId) {
          logger.error('Invalid verification request -> dropping', { queue });
          return channel.ack(msg);
        }
        const outcome = process(env);
        logger.info('Verification request processed', { kind, sagaId: env.payload.sagaId, outcome });
        channel.ack(msg);
      } catch (err) {
        logger.error('Verification request failed, requeueing', { queue, err: err.message });
        setTimeout(() => channel.nack(msg, false, true), 1000);
      }
    });
    logger.info('Verification participant started', { kind, queue });
  })().catch((err) => logger.error('Verification participant failed to start', { err: err.message }));
}

module.exports = { startVerificationParticipant };
