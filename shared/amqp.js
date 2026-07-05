// RabbitMQ connection + topology helpers with bounded retry.
// Reused by every service so infra-startup ordering never crashes a container.

const amqp = require('amqplib');
const { EXCHANGES, QUEUES } = require('./topology');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Connect with bounded exponential backoff. Never rejects — retries forever
 * so a service survives RabbitMQ not being ready yet (spec section 17).
 */
async function connectWithRetry(url, logger, { maxDelayMs = 15000 } = {}) {
  let attempt = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      const conn = await amqp.connect(url);
      conn.on('error', (err) => logger.error('RabbitMQ connection error', { err: err.message }));
      conn.on('close', () => logger.warn('RabbitMQ connection closed'));
      logger.info('Connected to RabbitMQ');
      return conn;
    } catch (err) {
      attempt += 1;
      const delay = Math.min(maxDelayMs, 500 * 2 ** attempt);
      logger.warn(`RabbitMQ unavailable, retry #${attempt} in ${delay}ms`, { err: err.message });
      await sleep(delay);
    }
  }
}

/**
 * Declare the full NEBULYNX topology (idempotent). Every service calls this on
 * channel creation so topology exists regardless of container start order.
 */
async function assertTopology(channel) {
  await channel.assertExchange(EXCHANGES.events, 'topic', { durable: true });
  await channel.assertExchange(EXCHANGES.commands, 'topic', { durable: true });
  for (const q of Object.values(QUEUES)) {
    await channel.assertQueue(q.name, { durable: true });
    for (const binding of q.bindings) {
      await channel.bindQueue(q.name, q.exchange, binding);
    }
  }
}

// Back-compat alias (phase-1 modules call assertBaseTopology).
const assertBaseTopology = assertTopology;

module.exports = { connectWithRetry, assertTopology, assertBaseTopology, sleep };
