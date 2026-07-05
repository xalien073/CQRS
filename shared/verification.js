// Release-saga verification contract (spec1 §5.5 / §6).
// Shared messaging constants + payload shapes only — no domain logic.

// kind -> message types + routing keys for the request/response pairs.
const VERIFICATIONS = {
  production: {
    requestType: 'RequestProductionReadinessVerification',
    successType: 'ProductionReadinessVerified',
    rejectedType: 'ProductionReadinessRejected',
  },
  localization: {
    requestType: 'RequestLocalizationReadinessVerification',
    successType: 'LocalizationReadinessVerified',
    rejectedType: 'LocalizationReadinessRejected',
  },
  rights: {
    requestType: 'RequestDistributionRightsVerification',
    successType: 'DistributionRightsVerified',
    rejectedType: 'DistributionRightsRejected',
  },
};

/**
 * Payload of a verification request (commands exchange). The saga id doubles as
 * the aggregateId of the request envelope; participants echo it back.
 */
function verificationRequestPayload({
  sagaId, releaseRequestId, episodeId, animeId, territory, platform, channel, language, scheduledAtUtc,
}) {
  return { sagaId, releaseRequestId, episodeId, animeId, territory, platform, channel, language, scheduledAtUtc };
}

/** Payload of a verification response (events exchange). verdict: 'VERIFIED' | 'REJECTED'. */
function verificationResponsePayload({ sagaId, releaseRequestId, kind, verdict, reason }) {
  return { sagaId, releaseRequestId, kind, verdict, reason: reason || null };
}

/** Extract the verification kind from a response message type, or null. */
function kindOfResponseType(messageType) {
  for (const [kind, v] of Object.entries(VERIFICATIONS)) {
    if (messageType === v.successType || messageType === v.rejectedType) return kind;
  }
  return null;
}

module.exports = { VERIFICATIONS, verificationRequestPayload, verificationResponsePayload, kindOfResponseType };
