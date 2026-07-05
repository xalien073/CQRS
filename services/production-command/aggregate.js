// EpisodeProduction aggregate — pure domain behavior (no infrastructure).
// Each method validates invariants and returns the next state + the domain event
// to persist, or throws a DomainError (-> HTTP 422) / ConcurrencyError (-> 409).

const { isStage, nextStage } = require('./stages');
const { DomainError, ConcurrencyError } = require('./shared/errors');

function assertVersion(state, expectedVersion) {
  if (expectedVersion !== undefined && expectedVersion !== null && expectedVersion !== state.version) {
    throw new ConcurrencyError(
      `Stale aggregate version: expected ${expectedVersion}, current ${state.version}`
    );
  }
}

function assertMutable(state) {
  if (state.status === 'COMPLETED') throw new DomainError('Production already completed');
  if (state.status === 'BLOCKED') throw new DomainError('Production is BLOCKED — resolve the blocker first');
}

// --- Command behaviors. Each returns { state, eventType } ---

function startEpisodeProduction({ productionId, animeId, episodeId, animeTitle, season, episode }) {
  if (!animeTitle || season == null || episode == null) {
    throw new DomainError('animeTitle, season and episode are required');
  }
  const state = {
    productionId,
    animeId: animeId || null,
    episodeId: episodeId || null,
    animeTitle,
    season: Number(season),
    episode: Number(episode),
    studioId: null,
    studioName: null,
    currentStage: 'PLANNED',
    stageState: 'COMPLETED', // PLANNED is implicitly complete
    status: 'ACTIVE',
    blockerReason: null,
    blockedSinceUtc: null,
    rejectionReason: null,
    deliveryReady: false,
    version: 1,
  };
  return { state, eventType: 'EpisodeProductionStarted' };
}

function assignStudio(state, { studioId, studioName, expectedVersion }) {
  assertVersion(state, expectedVersion);
  if (state.status === 'COMPLETED') throw new DomainError('Production already completed');
  if (!studioId || !studioName) throw new DomainError('studioId and studioName are required');
  const next = { ...state, studioId, studioName, version: state.version + 1 };
  return { state: next, eventType: 'StudioAssignedToProduction' };
}

function startProductionStage(state, { stage, expectedVersion }) {
  assertVersion(state, expectedVersion);
  assertMutable(state);
  if (!isStage(stage)) throw new DomainError(`Unknown stage: ${stage}`);
  if (state.stageState === 'IN_PROGRESS') {
    throw new DomainError(`Stage ${state.currentStage} is already in progress`);
  }
  if (state.stageState === 'REJECTED') {
    throw new DomainError(`Stage ${state.currentStage} was rejected — reopen it before progressing`);
  }
  const expected = nextStage(state.currentStage);
  if (stage !== expected) {
    throw new DomainError(`Stages cannot be skipped: next stage is ${expected}, got ${stage}`);
  }
  const next = { ...state, currentStage: stage, stageState: 'IN_PROGRESS', version: state.version + 1 };
  return { state: next, eventType: 'ProductionStageStarted' };
}

function completeProductionStage(state, { stage, expectedVersion }) {
  assertVersion(state, expectedVersion);
  assertMutable(state);
  if (stage !== state.currentStage || state.stageState !== 'IN_PROGRESS') {
    throw new DomainError(`Cannot complete stage ${stage}: it is not in progress`);
  }
  const next = { ...state, stageState: 'COMPLETED', version: state.version + 1 };
  let eventType = 'ProductionStageCompleted';
  if (stage === 'DELIVERY_READY') next.deliveryReady = true;
  if (stage === 'COMPLETED') {
    // Reaching COMPLETED is only possible after QUALITY_CONTROL + DELIVERY_READY (ordering invariant).
    next.status = 'COMPLETED';
    next.deliveryReady = true;
    eventType = 'EpisodeProductionCompleted';
  }
  return { state: next, eventType };
}

function rejectProductionStage(state, { stage, reason, expectedVersion }) {
  assertVersion(state, expectedVersion);
  assertMutable(state);
  if (stage !== state.currentStage || state.stageState !== 'IN_PROGRESS') {
    throw new DomainError(`Cannot reject stage ${stage}: it is not in progress`);
  }
  if (!reason) throw new DomainError('Rejection reason is required');
  const next = { ...state, stageState: 'REJECTED', rejectionReason: reason, version: state.version + 1 };
  return { state: next, eventType: 'ProductionStageRejected' };
}

function reopenProductionStage(state, { stage, expectedVersion }) {
  assertVersion(state, expectedVersion);
  assertMutable(state);
  if (stage !== state.currentStage || state.stageState !== 'REJECTED') {
    throw new DomainError(`Cannot reopen stage ${stage}: it is not rejected`);
  }
  const next = { ...state, stageState: 'IN_PROGRESS', rejectionReason: null, version: state.version + 1 };
  return { state: next, eventType: 'ProductionStageReopened' };
}

function reportProductionBlocker(state, { reason, expectedVersion }) {
  assertVersion(state, expectedVersion);
  if (state.status === 'COMPLETED') throw new DomainError('Production already completed');
  if (state.status === 'BLOCKED') throw new DomainError('Production is already blocked');
  if (!reason) throw new DomainError('Blocker reason is required');
  const next = {
    ...state, status: 'BLOCKED', blockerReason: reason,
    blockedSinceUtc: new Date().toISOString(), version: state.version + 1,
  };
  return { state: next, eventType: 'ProductionBlockerReported' };
}

function resolveProductionBlocker(state, { expectedVersion }) {
  assertVersion(state, expectedVersion);
  if (state.status !== 'BLOCKED') throw new DomainError('Production is not blocked');
  const next = { ...state, status: 'ACTIVE', blockerReason: null, blockedSinceUtc: null, version: state.version + 1 };
  return { state: next, eventType: 'ProductionBlockerResolved' };
}

function markEpisodeDeliveryReady(state, { expectedVersion }) {
  assertVersion(state, expectedVersion);
  assertMutable(state); // BLOCKED (unresolved blockers) prevents delivery readiness
  if (state.deliveryReady) throw new DomainError('Episode is already delivery-ready');
  if (!(state.currentStage === 'QUALITY_CONTROL' && state.stageState === 'COMPLETED')) {
    throw new DomainError('Delivery readiness requires QUALITY_CONTROL to be completed');
  }
  const next = {
    ...state, currentStage: 'DELIVERY_READY', stageState: 'COMPLETED',
    deliveryReady: true, version: state.version + 1,
  };
  return { state: next, eventType: 'EpisodeMarkedDeliveryReady' };
}

module.exports = {
  DomainError,
  ConcurrencyError,
  startEpisodeProduction,
  assignStudio,
  startProductionStage,
  completeProductionStage,
  rejectProductionStage,
  reopenProductionStage,
  reportProductionBlocker,
  resolveProductionBlocker,
  markEpisodeDeliveryReady,
};
