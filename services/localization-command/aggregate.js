// LocalizationJob aggregate — pure domain behavior (no infrastructure).
// Identity: (episodeId, language, territory, type). The jobId is derived from the
// identity, so duplicate jobs collide on the primary key (spec1 §5.3).

const { DomainError, ConcurrencyError } = require('./shared/errors');

const TYPES = ['SUB', 'DUB'];
const REJECT_RETURN_STAGES = ['TRANSLATION_IN_PROGRESS', 'SUBTITLE_PRODUCTION', 'DUB_RECORDING'];

function assertVersion(state, expectedVersion) {
  if (expectedVersion !== undefined && expectedVersion !== null && expectedVersion !== state.version) {
    throw new ConcurrencyError(`Stale aggregate version: expected ${expectedVersion}, current ${state.version}`);
  }
}

const jobIdFor = ({ episodeId, language, territory, type }) =>
  `${episodeId}_${language}_${territory}_${type}`.toLowerCase();

function assertNotTerminal(state) {
  if (state.state === 'APPROVED') throw new DomainError('Localization job is already approved (terminal)');
}

// --- Command behaviors. Each returns { state, eventType } ---

function requestLocalization({ episodeId, animeId, animeTitle, language, territory, type, requestedBy }) {
  if (!episodeId || !language || !territory || !type) {
    throw new DomainError('episodeId, language, territory and type are required');
  }
  const normalizedType = String(type).toUpperCase();
  if (!TYPES.includes(normalizedType)) throw new DomainError(`type must be one of ${TYPES.join(', ')}`);
  const state = {
    jobId: jobIdFor({ episodeId, language, territory, type: normalizedType }),
    episodeId,
    animeId: animeId || null,
    animeTitle: animeTitle || null,
    language,
    territory: String(territory).toUpperCase(),
    type: normalizedType,
    requestedBy: requestedBy || null,
    vendorId: null,
    vendorName: null,
    state: 'REQUESTED',
    translationSubmitted: false,
    translationApproved: false,
    rejectionReason: null,
    version: 1,
  };
  return { state, eventType: 'LocalizationRequested' };
}

function assignLocalizationVendor(state, { vendorId, vendorName, expectedVersion }) {
  assertVersion(state, expectedVersion);
  assertNotTerminal(state);
  if (!vendorId || !vendorName) throw new DomainError('vendorId and vendorName are required');
  const next = { ...state, vendorId, vendorName, version: state.version + 1 };
  return { state: next, eventType: 'LocalizationVendorAssigned' };
}

function startTranslation(state, { expectedVersion }) {
  assertVersion(state, expectedVersion);
  if (state.state !== 'REQUESTED') {
    throw new DomainError(`Translation can only start from REQUESTED (current: ${state.state})`);
  }
  const next = { ...state, state: 'TRANSLATION_IN_PROGRESS', rejectionReason: null, version: state.version + 1 };
  return { state: next, eventType: 'TranslationStarted' };
}

function submitTranslation(state, { assetUrl, expectedVersion }) {
  assertVersion(state, expectedVersion);
  if (state.state !== 'TRANSLATION_IN_PROGRESS') {
    throw new DomainError(`Translation can only be submitted from TRANSLATION_IN_PROGRESS (current: ${state.state})`);
  }
  const next = {
    ...state, state: 'TRANSLATION_REVIEW', translationSubmitted: true,
    translationAssetUrl: assetUrl || null, version: state.version + 1,
  };
  return { state: next, eventType: 'TranslationSubmitted' };
}

function approveTranslation(state, { expectedVersion }) {
  assertVersion(state, expectedVersion);
  if (state.state !== 'TRANSLATION_REVIEW') {
    throw new DomainError(`Translation can only be approved from TRANSLATION_REVIEW (current: ${state.state})`);
  }
  if (!state.translationSubmitted) {
    throw new DomainError('Translation approval requires submitted translation assets');
  }
  const next = { ...state, translationApproved: true, version: state.version + 1 };
  return { state: next, eventType: 'TranslationApproved' };
}

function startSubtitleProduction(state, { expectedVersion }) {
  assertVersion(state, expectedVersion);
  if (state.type !== 'SUB') throw new DomainError('Subtitle production applies to SUB jobs only');
  if (state.state !== 'TRANSLATION_REVIEW' || !state.translationApproved) {
    throw new DomainError('Subtitle production requires an approved translation');
  }
  const next = { ...state, state: 'SUBTITLE_PRODUCTION', rejectionReason: null, version: state.version + 1 };
  return { state: next, eventType: 'SubtitleProductionStarted' };
}

function startDubRecording(state, { expectedVersion }) {
  assertVersion(state, expectedVersion);
  if (state.type !== 'DUB') throw new DomainError('Dub recording applies to DUB jobs only');
  if (state.state !== 'TRANSLATION_REVIEW' || !state.translationApproved) {
    throw new DomainError('Dub recording requires an approved translation');
  }
  const next = { ...state, state: 'DUB_RECORDING', rejectionReason: null, version: state.version + 1 };
  return { state: next, eventType: 'DubRecordingStarted' };
}

function submitLocalizationForQC(state, { expectedVersion }) {
  assertVersion(state, expectedVersion);
  if (!['SUBTITLE_PRODUCTION', 'DUB_RECORDING'].includes(state.state)) {
    throw new DomainError(`QC requires subtitle/dub assets in production (current: ${state.state})`);
  }
  const next = { ...state, state: 'LOCALIZATION_QC', version: state.version + 1 };
  return { state: next, eventType: 'LocalizationSubmittedForQC' };
}

function rejectLocalization(state, { returnTo, reason, expectedVersion }) {
  assertVersion(state, expectedVersion);
  if (!['LOCALIZATION_QC', 'TRANSLATION_REVIEW'].includes(state.state)) {
    throw new DomainError(`Rejection is only possible from review/QC states (current: ${state.state})`);
  }
  if (!reason) throw new DomainError('Rejection reason is required');
  if (!REJECT_RETURN_STAGES.includes(returnTo)) {
    throw new DomainError(`returnTo must be one of ${REJECT_RETURN_STAGES.join(', ')}`);
  }
  if (returnTo === 'SUBTITLE_PRODUCTION' && state.type !== 'SUB') {
    throw new DomainError('Cannot return a DUB job to SUBTITLE_PRODUCTION');
  }
  if (returnTo === 'DUB_RECORDING' && state.type !== 'DUB') {
    throw new DomainError('Cannot return a SUB job to DUB_RECORDING');
  }
  const next = {
    ...state, state: returnTo, rejectionReason: reason,
    // Returning to translation invalidates prior review outcomes.
    translationApproved: returnTo === 'TRANSLATION_IN_PROGRESS' ? false : state.translationApproved,
    translationSubmitted: returnTo === 'TRANSLATION_IN_PROGRESS' ? false : state.translationSubmitted,
    version: state.version + 1,
  };
  return { state: next, eventType: 'LocalizationRejected' };
}

function approveLocalization(state, { expectedVersion }) {
  assertVersion(state, expectedVersion);
  if (state.state !== 'LOCALIZATION_QC') {
    throw new DomainError(`Localization can only be approved from LOCALIZATION_QC (current: ${state.state})`);
  }
  const next = { ...state, state: 'APPROVED', rejectionReason: null, version: state.version + 1 };
  return { state: next, eventType: 'LocalizationApproved' };
}

module.exports = {
  jobIdFor,
  requestLocalization,
  assignLocalizationVendor,
  startTranslation,
  submitTranslation,
  approveTranslation,
  startSubtitleProduction,
  startDubRecording,
  submitLocalizationForQC,
  rejectLocalization,
  approveLocalization,
};
