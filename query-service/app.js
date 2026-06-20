const express = require('express');
const mongoose = require('mongoose');
const amqp = require('amqplib');
const cors = require('cors');
const winston = require('winston');
const { OrderPlacedEvent, OrderCancelledEvent } = require('./events');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
  transports: [new winston.transports.Console()]
});

// MongoDB
mongoose.connect(process.env.MONGO_URI)
  .then(() => logger.info('✅ Connected to MongoDB Read Model'))
  .catch(err => logger.error('MongoDB error', err));

const OrderProjection = mongoose.model('Order', new mongoose.Schema({
  orderId: { type: String, unique: true },
  customerId: String,
  status: String,
  items: Array,
  total: Number,
  createdAt: String,
  updatedAt: String
}, { timestamps: true }));

// RabbitMQ Consumer
let channel;
async function startConsumer() {
  try {
    const conn = await amqp.connect(process.env.RABBITMQ_URL);
    channel = await conn.createChannel();
    await channel.assertExchange('order_events', 'topic', { durable: true });
    const q = await channel.assertQueue('order_query_queue', { durable: true });
    await channel.bindQueue(q.queue, 'order_events', 'order.#');

    channel.consume(q.queue, async (msg) => {
      try {
        const event = JSON.parse(msg.content.toString());
        logger.info(`Received event: ${event.type}`);

        await OrderProjection.updateOne(
          { orderId: event.orderId },
          { $set: { ...event, updatedAt: new Date().toISOString() } },
          { upsert: true }
        );
        channel.ack(msg);
      } catch (e) {
        logger.error('Event processing failed', e);
        channel.nack(msg);
      }
    });
    logger.info('✅ Query consumer started');
  } catch (err) {
    logger.error('Consumer retrying', err);
    setTimeout(startConsumer, 3000);
  }
}
startConsumer();

// Queries
app.get('/queries/customer/:customerId/orders', async (req, res) => {
  const orders = await OrderProjection.find({ customerId: req.params.customerId }).sort({ createdAt: -1 });
  res.json(orders);
});

app.get('/queries/orders/:orderId', async (req, res) => {
  const order = await OrderProjection.findOne({ orderId: req.params.orderId });
  res.json(order || { error: 'Not found' });
});

app.get('/health', (req, res) => res.json({ status: 'healthy' }));

app.listen(PORT, () => logger.info(`🚀 Query Service running on ${PORT}`));