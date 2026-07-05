// Production readiness verification (release-saga participant).
// Reads ONLY this service's own SQLite write model.

const { startVerificationParticipant } = require('./shared/verifier');
const { QUEUES } = require('./shared/topology');

function decide(payload, db) {
  const rows = db.prepare('SELECT state_json FROM episode_production WHERE episode_id=?').all(payload.episodeId);
  if (rows.length === 0) {
    return { verdict: 'REJECTED', reason: `No production found for episode ${payload.episodeId}` };
  }
  const ready = rows.map((r) => JSON.parse(r.state_json))
    .some((s) => s.deliveryReady === true || s.status === 'COMPLETED');
  return ready
    ? { verdict: 'VERIFIED' }
    : { verdict: 'REJECTED', reason: `Episode ${payload.episodeId} is not delivery-ready` };
}

function startVerificationConsumer({ db, connection, logger }) {
  startVerificationParticipant({
    db, connection, logger,
    kind: 'production',
    queue: QUEUES.productionVerification.name,
    decide,
  });
}

module.exports = { startVerificationConsumer };
