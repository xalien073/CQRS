class OrderPlacedEvent {
  constructor(data) {
    this.type = 'OrderPlaced';
    this.orderId = data.orderId;
    this.customerId = data.customerId;
    this.items = data.items;
    this.total = data.total;
    this.timestamp = data.timestamp;
    this.version = 1;
  }
}

class OrderCancelledEvent {
  constructor(data) {
    this.type = 'OrderCancelled';
    this.orderId = data.orderId;
    this.reason = data.reason;
    this.timestamp = data.timestamp;
    this.version = 1;
  }
}

module.exports = { OrderPlacedEvent, OrderCancelledEvent };
