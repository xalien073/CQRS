// ReleaseSaga aggregate — pure state machine for the release process manager.
// Tracks three verification outcomes; terminal when all resolve (or timeout).

const { DomainError, ConcurrencyError } = require('./shared/errors');

const KINDS = ['production', 'localization', 'rights'];
const TERMINAL = ['APPROVED', 'REJECTED', 'TIMED_OUT'];

function isTerminal(state) {
  return TERMINAL.includes(state.sagaStatus);
}

function startSaga({
  sagaId, releaseRequestId, episodeId, animeId, animeTitle, territory, platform, channel,
  language, scheduledAtUtc, timeoutSeconds,
}) {
  if (!episodeId || !animeId || !territory || !platform || !language || !scheduledAtUtc) {
    throw new DomainError('episodeId, animeId, territory, platform, language and scheduledAtUtc are required');
  }
  if (new Date(scheduledAtUtc).toString() === 'Invalid Date') {
    throw new DomainError('scheduledAtUtc must be an ISO-8601 date');
  }
  const state = {
    sagaId,
    releaseRequestId,
    episodeId,
    animeId,
    animeTitle: animeTitle || null,
    territory: String(territory).toUpperCase(),
    platform,
    channel: String(channel || 'SVOD').toUpperCase(),
    language,
    scheduledAtUtc,
    production: 'PENDING',
    localization: 'PENDING',
    rights: 'PENDING',
    reasons: {},
    sagaStatus: 'IN_PROGRESS',
    timeoutAtUtc: new Date(Date.now() + (timeoutSeconds || 120) * 1000).toISOString(),
    version: 1,
  };
  return { state, eventType: 'ReleaseSagaStarted' };
}

/**
 * Apply a verification response. Duplicate/out-of-order/stale responses and messages
 * arriving after a terminal state are all no-ops (return null -> caller just ACKs).
 */
function applyVerification(state, { kind, verdict, reason }) {
  if (!KINDS.includes(kind)) throw new DomainError(`Unknown verification kind: ${kind}`);
  if (isTerminal(state)) return null; // late message after terminal outcome — safe no-op
  if (state[kind] !== 'PENDING') return null; // duplicate response — safe no-op

  const next = { ...state, reasons: { ...state.reasons }, version: state.version + 1 };
  next[kind] = verdict === 'VERIFIED' ? 'VERIFIED' : 'REJECTED';
  if (verdict !== 'VERIFIED' && reason) next.reasons[kind] = reason;

  const resolved = KINDS.every((k) => next[k] !== 'PENDING');
  let eventType = 'ReleaseSagaUpdated';
  if (resolved) {
    const allVerified = KINDS.every((k) => next[k] === 'VERIFIED');
    next.sagaStatus = allVerified ? 'APPROVED' : 'REJECTED';
    eventType = allVerified ? 'EpisodeReleaseApproved' : 'EpisodeReleaseRejected';
  }
  return { state: next, eventType };
}

/** Expire an in-progress saga past its timeout. */
function timeoutSaga(state) {
  if (isTerminal(state)) return null;
  const next = {
    ...state,
    sagaStatus: 'TIMED_OUT',
    reasons: { ...state.reasons, timeout: `No complete verification by ${state.timeoutAtUtc}` },
    version: state.version + 1,
  };
  return { state: next, eventType: 'EpisodeReleaseRejected' };
}

module.exports = { KINDS, isTerminal, startSaga, applyVerification, timeoutSaga, DomainError, ConcurrencyError };
