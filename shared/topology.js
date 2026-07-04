// NEBULYNX RabbitMQ topology + contract constants.
// Shared building block (messaging only — no domain models are shared across contexts).

const EXCHANGE = 'nebulynx.integration.events'; // topic, durable
const PROJECTION_QUEUE = 'projection.production'; // durable, owned by projection-service
const PROJECTION_BINDING = 'production.#';

// Message type -> versioned routing key.
const ROUTING_KEYS = {
  EpisodeProductionStarted: 'production.episode.started.v1',
  ProductionStageStarted: 'production.stage.started.v1',
  ProductionStageCompleted: 'production.stage.completed.v1',
  ProductionBlockerReported: 'production.blocker.reported.v1',
  ProductionBlockerResolved: 'production.blocker.resolved.v1',
  EpisodeProductionCompleted: 'production.episode.completed.v1',
};

const SCHEMA_VERSION = 1;

module.exports = {
  EXCHANGE,
  PROJECTION_QUEUE,
  PROJECTION_BINDING,
  ROUTING_KEYS,
  SCHEMA_VERSION,
};
