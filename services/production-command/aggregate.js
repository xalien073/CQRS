// EpisodeProduction aggregate — pure domain behavior (no infrastructure).
// Each method validates invariants and returns the next state + the domain event
// to persist, or throws a DomainError (-> HTTP 422) / ConcurrencyError (-> 409).

const { isStage, nextStage } = require('./stages');

class DomainError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DomainError';
    this.httpStatus = 422;
  }
}

class ConcurrencyError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConcurrencyError';
    this.httpStatus = 409;
  }
}

function assertVersion(state, expectedVersion) {
  if (expectedVersion !== undefined && expectedVersion !== null && expectedVersion !== state.version) {
    throw new ConcurrencyError(
      `Stale aggregate version: expected ${expectedVersion}, current ${state.version}`
    );
  }
}

// --- Command behaviors. Each returns { state, event } ---

function startEpisodeProduction({ productionId, animeTitle, season, episode }) {
  if (!animeTitle || season == null || episode == null) {
    throw new DomainError('animeTitle, season and episode are required');
  }
  const state = {
    productionId,
    animeTitle,
    season: Number(season),
    episode: Number(episode),
    currentStage: 'PLANNED',
    stageState: 'COMPLETED', // PLANNED is implicitly complete
    status: 'ACTIVE',
    blockerReason: null,
    version: 1,
  };
  return { state, eventType: 'EpisodeProductionStarted' };
}

function startProductionStage(state, { stage, expectedVersion }) {
  assertVersion(state, expectedVersion);
  if (state.status === 'COMPLETED') throw new DomainError('Production already completed');
  if (state.status === 'BLOCKED') throw new DomainError('Cannot start a stage while production is BLOCKED');
  if (!isStage(stage)) throw new DomainError(`Unknown stage: ${stage}`);
  if (state.stageState === 'IN_PROGRESS') {
    throw new DomainError(`Stage ${state.currentStage} is already in progress`);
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
  if (state.status === 'COMPLETED') throw new DomainError('Production already completed');
  if (state.status === 'BLOCKED') throw new DomainError('Cannot complete a stage while production is BLOCKED');
  if (stage !== state.currentStage || state.stageState !== 'IN_PROGRESS') {
    throw new DomainError(`Cannot complete stage ${stage}: it is not in progress`);
  }
  const next = { ...state, stageState: 'COMPLETED', version: state.version + 1 };
  let eventType = 'ProductionStageCompleted';
  if (stage === 'COMPLETED') {
    // Reaching COMPLETED is only possible after QUALITY_CONTROL + DELIVERY_READY (ordering invariant).
    next.status = 'COMPLETED';
    eventType = 'EpisodeProductionCompleted';
  }
  return { state: next, eventType };
}

function reportProductionBlocker(state, { reason, expectedVersion }) {
  assertVersion(state, expectedVersion);
  if (state.status === 'COMPLETED') throw new DomainError('Production already completed');
  if (state.status === 'BLOCKED') throw new DomainError('Production is already blocked');
  if (!reason) throw new DomainError('Blocker reason is required');
  const next = { ...state, status: 'BLOCKED', blockerReason: reason, version: state.version + 1 };
  return { state: next, eventType: 'ProductionBlockerReported' };
}

function resolveProductionBlocker(state, { expectedVersion }) {
  assertVersion(state, expectedVersion);
  if (state.status !== 'BLOCKED') throw new DomainError('Production is not blocked');
  const next = { ...state, status: 'ACTIVE', blockerReason: null, version: state.version + 1 };
  return { state: next, eventType: 'ProductionBlockerResolved' };
}

module.exports = {
  DomainError,
  ConcurrencyError,
  startEpisodeProduction,
  startProductionStage,
  completeProductionStage,
  reportProductionBlocker,
  resolveProductionBlocker,
};
