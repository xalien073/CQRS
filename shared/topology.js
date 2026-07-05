// NEBULYNX RabbitMQ topology + contract constants (spec1 §6).
// Shared building block (messaging only — no domain models are shared across contexts).

const EXCHANGES = {
  events: 'nebulynx.integration.events', // topic, durable — integration events
  commands: 'nebulynx.integration.commands', // topic, durable — saga verification requests
};

// Back-compat export (phase-1 services import EXCHANGE directly).
const EXCHANGE = EXCHANGES.events;

const SCHEMA_VERSION = 1;

// Message type -> versioned routing key on the EVENTS exchange.
const ROUTING_KEYS = {
  // --- Anime Catalog ---
  AnimeTitleCreated: 'catalog.anime-title.created.v1',
  AnimeMetadataUpdated: 'catalog.anime-title.metadata-updated.v1',
  SeasonCreated: 'catalog.season.created.v1',
  EpisodeAdded: 'catalog.episode.added.v1',
  EpisodeRenamed: 'catalog.episode.renamed.v1',
  AnimeTitleCancelled: 'catalog.anime-title.cancelled.v1',
  AnimeTitleArchived: 'catalog.anime-title.archived.v1',

  // --- Production Management ---
  EpisodeProductionStarted: 'production.episode.started.v1',
  StudioAssignedToProduction: 'production.studio.assigned.v1',
  ProductionStageStarted: 'production.stage.started.v1',
  ProductionStageCompleted: 'production.stage.completed.v1',
  ProductionStageRejected: 'production.stage.rejected.v1',
  ProductionStageReopened: 'production.stage.reopened.v1',
  ProductionBlockerReported: 'production.blocker.reported.v1',
  ProductionBlockerResolved: 'production.blocker.resolved.v1',
  EpisodeMarkedDeliveryReady: 'production.episode.delivery-ready.v1',
  EpisodeProductionCompleted: 'production.episode.completed.v1',

  // --- Localization Management ---
  LocalizationRequested: 'localization.job.requested.v1',
  LocalizationVendorAssigned: 'localization.job.vendor-assigned.v1',
  TranslationStarted: 'localization.job.translation-started.v1',
  TranslationSubmitted: 'localization.job.translation-submitted.v1',
  TranslationApproved: 'localization.job.translation-approved.v1',
  SubtitleProductionStarted: 'localization.job.subtitles-started.v1',
  DubRecordingStarted: 'localization.job.dub-started.v1',
  LocalizationSubmittedForQC: 'localization.job.qc-submitted.v1',
  LocalizationRejected: 'localization.job.rejected.v1',
  LocalizationApproved: 'localization.job.approved.v1',

  // --- Rights Management ---
  DistributionLicenseRegistered: 'rights.license.registered.v1',
  DistributionLicenseAmended: 'rights.license.amended.v1',
  DistributionLicenseSuspended: 'rights.license.suspended.v1',
  DistributionLicenseRevoked: 'rights.license.revoked.v1',
  DistributionLicenseWindowExtended: 'rights.license.window-extended.v1',

  // --- Release Orchestration (saga lifecycle, payload = saga state snapshot) ---
  ReleaseSagaStarted: 'release.saga.started.v1',
  ReleaseSagaUpdated: 'release.saga.updated.v1',
  EpisodeReleaseApproved: 'release.episode.approved.v1',
  EpisodeReleaseRejected: 'release.episode.rejected.v1',

  // --- Verification responses (published by participants on the events exchange) ---
  ProductionReadinessVerified: 'release.verification.production.succeeded.v1',
  ProductionReadinessRejected: 'release.verification.production.rejected.v1',
  LocalizationReadinessVerified: 'release.verification.localization.succeeded.v1',
  LocalizationReadinessRejected: 'release.verification.localization.rejected.v1',
  DistributionRightsVerified: 'release.verification.rights.succeeded.v1',
  DistributionRightsRejected: 'release.verification.rights.rejected.v1',
};

// Message type -> routing key on the COMMANDS exchange (saga verification requests).
const COMMAND_ROUTING_KEYS = {
  RequestProductionReadinessVerification: 'release.verification.production.requested.v1',
  RequestLocalizationReadinessVerification: 'release.verification.localization.requested.v1',
  RequestDistributionRightsVerification: 'release.verification.rights.requested.v1',
};

// Durable queues with explicit owners (spec1 §6 table).
const QUEUES = {
  projectionCatalog: {
    name: 'projection.catalog', exchange: EXCHANGES.events, bindings: ['catalog.#'],
  },
  projectionProduction: {
    name: 'projection.production', exchange: EXCHANGES.events, bindings: ['production.#'],
  },
  projectionLocalization: {
    name: 'projection.localization', exchange: EXCHANGES.events, bindings: ['localization.#'],
  },
  projectionRights: {
    name: 'projection.rights', exchange: EXCHANGES.events, bindings: ['rights.#'],
  },
  projectionRelease: {
    name: 'projection.release', exchange: EXCHANGES.events,
    bindings: ['release.episode.#', 'release.saga.#'],
  },
  productionVerification: {
    name: 'production.release-verification', exchange: EXCHANGES.commands,
    bindings: [COMMAND_ROUTING_KEYS.RequestProductionReadinessVerification],
  },
  localizationVerification: {
    name: 'localization.release-verification', exchange: EXCHANGES.commands,
    bindings: [COMMAND_ROUTING_KEYS.RequestLocalizationReadinessVerification],
  },
  rightsVerification: {
    name: 'rights.release-verification', exchange: EXCHANGES.commands,
    bindings: [COMMAND_ROUTING_KEYS.RequestDistributionRightsVerification],
  },
  releaseProcessManager: {
    name: 'release.process-manager', exchange: EXCHANGES.events,
    bindings: ['release.verification.*.succeeded.v1', 'release.verification.*.rejected.v1'],
  },
  archive: {
    name: 'archive.integration-events', exchange: EXCHANGES.events, bindings: ['#'],
  },
  projectionExecutive: {
    name: 'projection.executive', exchange: EXCHANGES.events, bindings: ['#'],
  },
};

// Back-compat exports (phase-1 projection/outbox modules).
const PROJECTION_QUEUE = QUEUES.projectionProduction.name;
const PROJECTION_BINDING = QUEUES.projectionProduction.bindings[0];

module.exports = {
  EXCHANGES,
  EXCHANGE,
  SCHEMA_VERSION,
  ROUTING_KEYS,
  COMMAND_ROUTING_KEYS,
  QUEUES,
  PROJECTION_QUEUE,
  PROJECTION_BINDING,
};
