// Rights projection consumer: rights.# -> rights_expiration_dashboard.
// Payloads are full DistributionLicense snapshots.

const { QUEUES } = require('../shared/topology');
const { applyVersioned } = require('../lib/versioned');

module.exports = {
  consumerName: 'projection.rights',
  queue: QUEUES.projectionRights.name,

  async handle(env, { collections, failures, logger }) {
    const s = env.payload;
    await applyVersioned({
      coll: collections.rights_expiration_dashboard,
      id: env.aggregateId,
      incomingVersion: env.aggregateVersion,
      doc: {
        licenseId: s.licenseId,
        animeId: s.animeId,
        animeTitle: s.animeTitle || null,
        licensee: s.licensee,
        territory: s.territory,
        channel: s.channel,
        exclusive: !!s.exclusive,
        windowStartUtc: s.windowStartUtc,
        windowEndUtc: s.windowEndUtc,
        status: s.status,
        suspensionReason: s.suspensionReason || null,
        lastEventType: env.messageType,
        correlationId: env.correlationId,
      },
      failures, logger, messageId: env.messageId, messageType: env.messageType,
    });
  },
};
