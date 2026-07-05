// DistributionLicense aggregate — pure domain behavior (no infrastructure).
// The exclusivity-conflict invariant spans licenses, so it is enforced by the command
// service inside the same SQLite transaction (single-writer), not here.

const { DomainError, ConcurrencyError } = require('./shared/errors');

const CHANNELS = ['SVOD', 'AVOD', 'TV', 'THEATRICAL'];

function assertVersion(state, expectedVersion) {
  if (expectedVersion !== undefined && expectedVersion !== null && expectedVersion !== state.version) {
    throw new ConcurrencyError(`Stale aggregate version: expected ${expectedVersion}, current ${state.version}`);
  }
}

function assertNotRevoked(state) {
  if (state.status === 'REVOKED') throw new DomainError('Revoked licenses cannot be modified (terminal)');
}

function validateWindow(startUtc, endUtc) {
  if (!startUtc || !endUtc) throw new DomainError('windowStartUtc and windowEndUtc are required');
  if (new Date(startUtc).toString() === 'Invalid Date' || new Date(endUtc).toString() === 'Invalid Date') {
    throw new DomainError('windowStartUtc/windowEndUtc must be ISO-8601 dates');
  }
  if (new Date(startUtc) >= new Date(endUtc)) {
    throw new DomainError('License start date must precede expiration date');
  }
}

// --- Command behaviors. Each returns { state, eventType } ---

function registerDistributionLicense({
  licenseId, animeId, animeTitle, licensee, territory, channel, windowStartUtc, windowEndUtc, exclusive,
}) {
  if (!licenseId || !animeId || !licensee || !territory || !channel) {
    throw new DomainError('licenseId, animeId, licensee, territory and channel are required');
  }
  const normalizedChannel = String(channel).toUpperCase();
  if (!CHANNELS.includes(normalizedChannel)) {
    throw new DomainError(`channel must be one of ${CHANNELS.join(', ')}`);
  }
  validateWindow(windowStartUtc, windowEndUtc);
  const state = {
    licenseId,
    animeId,
    animeTitle: animeTitle || null,
    licensee,
    territory: String(territory).toUpperCase(),
    channel: normalizedChannel,
    windowStartUtc,
    windowEndUtc,
    exclusive: !!exclusive,
    status: 'ACTIVE',
    suspensionReason: null,
    version: 1,
  };
  return { state, eventType: 'DistributionLicenseRegistered' };
}

function amendDistributionLicense(state, { licensee, exclusive, expectedVersion }) {
  assertVersion(state, expectedVersion);
  assertNotRevoked(state);
  const next = {
    ...state,
    licensee: licensee !== undefined ? licensee : state.licensee,
    exclusive: exclusive !== undefined ? !!exclusive : state.exclusive,
    version: state.version + 1,
  };
  return { state: next, eventType: 'DistributionLicenseAmended' };
}

function suspendDistributionLicense(state, { reason, expectedVersion }) {
  assertVersion(state, expectedVersion);
  assertNotRevoked(state);
  if (state.status === 'SUSPENDED') throw new DomainError('License is already suspended');
  const next = { ...state, status: 'SUSPENDED', suspensionReason: reason || null, version: state.version + 1 };
  return { state: next, eventType: 'DistributionLicenseSuspended' };
}

function reinstateDistributionLicense(state, { expectedVersion }) {
  assertVersion(state, expectedVersion);
  assertNotRevoked(state);
  if (state.status !== 'SUSPENDED') throw new DomainError('Only suspended licenses can be reinstated');
  const next = { ...state, status: 'ACTIVE', suspensionReason: null, version: state.version + 1 };
  return { state: next, eventType: 'DistributionLicenseAmended' };
}

function revokeDistributionLicense(state, { reason, expectedVersion }) {
  assertVersion(state, expectedVersion);
  assertNotRevoked(state);
  const next = { ...state, status: 'REVOKED', revocationReason: reason || null, version: state.version + 1 };
  return { state: next, eventType: 'DistributionLicenseRevoked' };
}

function extendLicenseWindow(state, { newWindowEndUtc, expectedVersion }) {
  assertVersion(state, expectedVersion);
  assertNotRevoked(state);
  if (!newWindowEndUtc) throw new DomainError('newWindowEndUtc is required');
  if (new Date(newWindowEndUtc) <= new Date(state.windowEndUtc)) {
    throw new DomainError('Extension must move the window end later than the current end');
  }
  const next = { ...state, windowEndUtc: newWindowEndUtc, version: state.version + 1 };
  return { state: next, eventType: 'DistributionLicenseWindowExtended' };
}

module.exports = {
  CHANNELS,
  registerDistributionLicense,
  amendDistributionLicense,
  suspendDistributionLicense,
  reinstateDistributionLicense,
  revokeDistributionLicense,
  extendLicenseWindow,
};
