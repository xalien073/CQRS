// RabbitMQ connection + topology helpers with bounded retry.
// Reused by every service so infra-startup ordering never crashes a container.

const amqp = require('amqplib');
const { EXCHANGE, PROJECTION_QUEUE, PROJECTION_BINDING } = require('./topology');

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

/** Declare the durable topic exchange, projection queue and binding (idempotent). */
async function assertBaseTopology(channel) {
  await channel.assertExchange(EXCHANGE, 'topic', { durable: true });
  await channel.assertQueue(PROJECTION_QUEUE, { durable: true });
  await channel.bindQueue(PROJECTION_QUEUE, EXCHANGE, PROJECTION_BINDING);
}

module.exports = { connectWithRetry, assertBaseTopology, sleep };
