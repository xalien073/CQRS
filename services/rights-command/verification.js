// Distribution-rights verification (release-saga participant).
// Reads ONLY this service's own SQLite write model.

const { startVerificationParticipant } = require('./shared/verifier');
const { QUEUES } = require('./shared/topology');

function decide(payload, db) {
  const rows = db.prepare(
    `SELECT state_json FROM distribution_license
     WHERE anime_id=? AND territory=? AND channel=? AND status='ACTIVE'`
  ).all(payload.animeId, String(payload.territory).toUpperCase(), String(payload.channel || 'SVOD').toUpperCase());

  const at = new Date(payload.scheduledAtUtc);
  const covering = rows.map((r) => JSON.parse(r.state_json))
    .find((l) => new Date(l.windowStartUtc) <= at && at <= new Date(l.windowEndUtc));

  if (covering) return { verdict: 'VERIFIED' };
  return {
    verdict: 'REJECTED',
    reason: `No active ${payload.channel || 'SVOD'} license covers ${payload.animeId} in ${payload.territory} at ${payload.scheduledAtUtc}`,
  };
}

function startVerificationConsumer({ db, connection, logger }) {
  startVerificationParticipant({
    db, connection, logger,
    kind: 'rights',
    queue: QUEUES.rightsVerification.name,
    decide,
  });
}

module.exports = { startVerificationConsumer };
