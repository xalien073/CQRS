// Standard NEBULYNX integration-event envelope.
// All RabbitMQ integration events use this shape (prompt spec section 6).

const { v4: uuidv4 } = require('uuid');
const { SCHEMA_VERSION } = require('./topology');

/**
 * Build a standardized integration-event envelope.
 * `messageId` is deterministic per outbox row so that at-least-once
 * re-publishes carry the SAME id, enabling consumer-side idempotency.
 */
function createEnvelope({
  messageId,
  messageType,
  aggregateId,
  aggregateType,
  aggregateVersion,
  occurredAtUtc,
  correlationId,
  causationId,
  producer,
  payload,
}) {
  const nowUtc = new Date().toISOString();
  return {
    messageId: messageId || uuidv4(),
    messageType,
    schemaVersion: SCHEMA_VERSION,
    aggregateId,
    aggregateType,
    aggregateVersion,
    occurredAtUtc: occurredAtUtc || nowUtc,
    publishedAtUtc: nowUtc,
    correlationId: correlationId || uuidv4(),
    causationId: causationId || null,
    producer,
    payload: payload || {},
  };
}

function isValidEnvelope(env) {
  return (
    env &&
    typeof env.messageId === 'string' &&
    typeof env.messageType === 'string' &&
    typeof env.aggregateId === 'string' &&
    Number.isInteger(env.aggregateVersion)
  );
}

module.exports = { createEnvelope, isValidEnvelope };
