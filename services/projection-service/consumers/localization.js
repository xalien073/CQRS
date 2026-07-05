// Localization projection consumer: localization.# ->
//   localization_progress_view + the localization sub-part of anime_detail_view.
// Payloads are full LocalizationJob snapshots.

const { QUEUES } = require('../shared/topology');
const { applyVersioned, applySubVersioned } = require('../lib/versioned');

const safeKey = (id) => id.replace(/[^a-zA-Z0-9_-]/g, '_');

module.exports = {
  consumerName: 'projection.localization',
  queue: QUEUES.projectionLocalization.name,

  async handle(env, { collections, failures, logger }) {
    const id = env.aggregateId;
    const v = env.aggregateVersion;
    const s = env.payload;

    await applyVersioned({
      coll: collections.localization_progress_view,
      id, incomingVersion: v,
      doc: {
        jobId: s.jobId,
        episodeId: s.episodeId,
        animeId: s.animeId || null,
        animeTitle: s.animeTitle || null,
        language: s.language,
        territory: s.territory,
        type: s.type,
        state: s.state,
        vendorId: s.vendorId || null,
        vendorName: s.vendorName || null,
        translationSubmitted: !!s.translationSubmitted,
        translationApproved: !!s.translationApproved,
        rejectionReason: s.rejectionReason || null,
        approved: s.state === 'APPROVED',
        lastEventType: env.messageType,
        correlationId: env.correlationId,
      },
      failures, logger, messageId: env.messageId, messageType: env.messageType,
    });

    if (s.animeId) {
      const key = safeKey(id);
      await applySubVersioned({
        coll: collections.anime_detail_view,
        id: s.animeId,
        guardPath: `versions.localization_${key}`,
        incomingVersion: v,
        set: {
          [`localizations.${key}`]: {
            jobId: s.jobId, episodeId: s.episodeId, language: s.language,
            territory: s.territory, type: s.type, state: s.state, vendorName: s.vendorName || null,
          },
        },
        logger, messageType: env.messageType,
      });
    }
  },
};
