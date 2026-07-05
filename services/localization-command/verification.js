// Localization readiness verification (release-saga participant).
// Reads ONLY this service's own SQLite write model.

const { startVerificationParticipant } = require('./shared/verifier');
const { QUEUES } = require('./shared/topology');

function decide(payload, db) {
  const rows = db.prepare('SELECT state_json FROM localization_job WHERE episode_id=?').all(payload.episodeId);
  const jobs = rows.map((r) => JSON.parse(r.state_json));
  const match = jobs.find(
    (j) => j.language === payload.language
      && j.territory === String(payload.territory).toUpperCase()
      && j.state === 'APPROVED'
  );
  if (match) return { verdict: 'VERIFIED' };
  return {
    verdict: 'REJECTED',
    reason: `No approved ${payload.language}/${payload.territory} localization for episode ${payload.episodeId}`,
  };
}

function startVerificationConsumer({ db, connection, logger }) {
  startVerificationParticipant({
    db, connection, logger,
    kind: 'localization',
    queue: QUEUES.localizationVerification.name,
    decide,
  });
}

module.exports = { startVerificationConsumer };
