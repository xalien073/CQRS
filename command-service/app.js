const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const amqp = require('amqplib');
const { v4: uuidv4 } = require('uuid');
const cors = require('cors');
const winston = require('winston');
const { OrderPlacedEvent, OrderCancelledEvent } = require('./events');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.json()
  ),
  transports: [new winston.transports.Console()]
});

const dbPath = process.env.DB_PATH || './orders.db';
const db = new sqlite3.Database(dbPath);

// Initialize schema
db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS orders (
    orderId TEXT PRIMARY KEY,
    customerId TEXT NOT NULL,
    status TEXT DEFAULT 'Pending',
    total REAL,
    createdAt TEXT,
    updatedAt TEXT
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    orderId TEXT,
    productId TEXT,
    quantity INTEGER,
    price REAL,
    FOREIGN KEY (orderId) REFERENCES orders(orderId)
  )`);

  logger.info('✅ Write DB (SQLite) initialized');
});

// RabbitMQ
let channel;
async function connectRabbitMQ() {
  try {
    const conn = await amqp.connect(process.env.RABBITMQ_URL);
    channel = await conn.createChannel();
    await channel.assertExchange('order_events', 'topic', { durable: true });
    logger.info('✅ Connected to RabbitMQ');
  } catch (err) {
    logger.error('RabbitMQ retrying...', err);
    setTimeout(connectRabbitMQ, 3000);
  }
}
connectRabbitMQ();

async function publishEvent(event) {
  if (!channel) return;
  const routingKey = `order.${event.type.toLowerCase().replace('order', '')}`;
  channel.publish('order_events', routingKey, Buffer.from(JSON.stringify(event)), { persistent: true });
  logger.info(`Event published: ${event.type}`, { orderId: event.orderId });
}

// Place Order
app.post('/commands/place-order', async (req, res) => {
  const { customerId, items = [] } = req.body;
  if (!customerId || items.length === 0) {
    return res.status(400).json({ error: 'customerId and items required' });
  }

  const orderId = uuidv4();
  const total = items.reduce((sum, i) => sum + (i.price * i.quantity), 0);
  const timestamp = new Date().toISOString();

  db.serialize(() => {
    db.run('BEGIN TRANSACTION');

    db.run(`INSERT INTO orders (orderId, customerId, status, total, createdAt, updatedAt) 
            VALUES (?, ?, 'Pending', ?, ?, ?)`,
      [orderId, customerId, total, timestamp, timestamp]);

    const stmt = db.prepare(`INSERT INTO order_items (orderId, productId, quantity, price) VALUES (?, ?, ?, ?)`);
    items.forEach(item => stmt.run(orderId, item.productId, item.quantity, item.price));
    stmt.finalize();

    db.run('COMMIT', (err) => {
      if (err) {
        logger.error('Transaction failed', err);
        return res.status(500).json({ error: 'Failed to place order' });
      }

      const event = new OrderPlacedEvent({ orderId, customerId, items, total, timestamp });
      publishEvent(event);

      res.status(202).json({ orderId, status: 'Pending', message: 'Order accepted (Eventual Consistency)' });
    });
  });
});

app.listen(PORT, () => logger.info(`🚀 Command Service running on ${PORT}`));