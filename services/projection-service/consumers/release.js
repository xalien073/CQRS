// Release projection consumer: release.saga.# + release.episode.# ->
//   release_saga_dashboard, regional_release_calendar, upcoming_releases_view,
//   plus the releases sub-part of anime_detail_view.
// Payloads are full ReleaseSaga snapshots.

const { QUEUES } = require('../shared/topology');
const { applyVersioned, applySubVersioned } = require('../lib/versioned');

const safeKey = (id) => id.replace(/[^a-zA-Z0-9_-]/g, '_');

module.exports = {
  consumerName: 'projection.release',
  queue: QUEUES.projectionRelease.name,

  async handle(env, { collections, failures, logger }) {
    const id = env.aggregateId; // sagaId
    const v = env.aggregateVersion;
    const s = env.payload;

    // 1. Saga dashboard — one doc per saga.
    await applyVersioned({
      coll: collections.release_saga_dashboard,
      id, incomingVersion: v,
      doc: {
        sagaId: s.sagaId,
        releaseRequestId: s.releaseRequestId,
        episodeId: s.episodeId,
        animeId: s.animeId,
        animeTitle: s.animeTitle || null,
        territory: s.territory,
        platform: s.platform,
        channel: s.channel,
        language: s.language,
        scheduledAtUtc: s.scheduledAtUtc,
        production: s.production,
        localization: s.localization,
        rights: s.rights,
        reasons: s.reasons || {},
        sagaStatus: s.sagaStatus,
        timeoutAtUtc: s.timeoutAtUtc,
        lastEventType: env.messageType,
        correlationId: env.correlationId,
      },
      failures, logger, messageId: env.messageId, messageType: env.messageType,
    });

    // 2. Approved releases feed the calendar + upcoming views.
    if (s.sagaStatus === 'APPROVED') {
      const releaseDoc = {
        sagaId: s.sagaId,
        releaseRequestId: s.releaseRequestId,
        episodeId: s.episodeId,
        animeId: s.animeId,
        animeTitle: s.animeTitle || null,
        territory: s.territory,
        platform: s.platform,
        language: s.language,
        scheduledAtUtc: s.scheduledAtUtc,
        releaseDate: (s.scheduledAtUtc || '').slice(0, 10),
        status: 'APPROVED',
      };
      await applyVersioned({
        coll: collections.regional_release_calendar,
        id, incomingVersion: v, doc: releaseDoc,
        failures, logger, messageId: env.messageId, messageType: env.messageType,
      });
      await applyVersioned({
        coll: collections.upcoming_releases_view,
        id, incomingVersion: v, doc: releaseDoc,
        failures, logger, messageId: env.messageId, messageType: env.messageType,
      });
    }

    // 3. Cross-context detail view (per-saga guard).
    if (s.animeId) {
      const key = safeKey(id);
      await applySubVersioned({
        coll: collections.anime_detail_view,
        id: s.animeId,
        guardPath: `versions.release_${key}`,
        incomingVersion: v,
        set: {
          [`releases.${key}`]: {
            sagaId: s.sagaId, episodeId: s.episodeId, territory: s.territory,
            platform: s.platform, language: s.language, scheduledAtUtc: s.scheduledAtUtc,
            status: s.sagaStatus,
          },
        },
        logger, messageType: env.messageType,
      });
    }
  },
};
