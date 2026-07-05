// Production projection consumer: production.# ->
//   episode_production_dashboard, episode_production_timeline,
//   production_risk_dashboard, studio_workload_dashboard,
//   plus the production sub-part of anime_detail_view.
// Payloads are full EpisodeProduction snapshots.

const { QUEUES } = require('../shared/topology');
const { applyVersioned, applySubVersioned } = require('../lib/versioned');

// Read-model stage ordering (owned by the read side; not a shared domain model).
const STAGES = [
  'PLANNED', 'SCRIPTING', 'STORYBOARDING', 'KEY_ANIMATION', 'IN_BETWEEN_ANIMATION',
  'COLORING', 'COMPOSITING', 'VOICE_RECORDING', 'EDITING', 'QUALITY_CONTROL',
  'DELIVERY_READY', 'COMPLETED',
];

function toDashboardDoc(env) {
  const s = env.payload;
  const stageIndex = STAGES.indexOf(s.currentStage);
  const completedStages = s.stageState === 'COMPLETED' ? stageIndex : Math.max(0, stageIndex - 1);
  return {
    animeId: s.animeId || null,
    episodeId: s.episodeId || null,
    animeTitle: s.animeTitle,
    season: s.season,
    episode: s.episode,
    studioId: s.studioId || null,
    studioName: s.studioName || null,
    currentStage: s.currentStage,
    stageState: s.stageState,
    status: s.status,
    blockerReason: s.blockerReason || null,
    deliveryReady: s.currentStage === 'DELIVERY_READY' || s.currentStage === 'COMPLETED' || !!s.deliveryReady,
    atRisk: s.status === 'BLOCKED' || s.stageState === 'REJECTED',
    stageIndex,
    totalStages: STAGES.length - 1,
    progressPercent: Math.round((completedStages / (STAGES.length - 1)) * 100),
    lastEventType: env.messageType,
    correlationId: env.correlationId,
  };
}

module.exports = {
  consumerName: 'projection.production',
  queue: QUEUES.projectionProduction.name,

  async handle(env, { collections, failures, logger }) {
    const id = env.aggregateId;
    const v = env.aggregateVersion;
    const s = env.payload;
    const doc = toDashboardDoc(env);

    // 1. Purpose-built dashboard (whole-doc guard).
    await applyVersioned({
      coll: collections.episode_production_dashboard,
      id, incomingVersion: v, doc, failures, logger,
      messageId: env.messageId, messageType: env.messageType,
    });

    // 2. Stage timeline: guarded append — the version guard makes duplicates no-ops.
    try {
      await collections.episode_production_timeline.updateOne(
        { _id: id, $or: [{ projectionVersion: { $exists: false } }, { projectionVersion: { $lt: v } }] },
        {
          $set: {
            animeId: doc.animeId, animeTitle: doc.animeTitle, season: doc.season, episode: doc.episode,
            projectionVersion: v, lastUpdatedAtUtc: new Date().toISOString(),
          },
          $push: {
            entries: {
              version: v, eventType: env.messageType, stage: s.currentStage,
              stageState: s.stageState, status: s.status, blockerReason: s.blockerReason || null,
              at: env.occurredAtUtc,
            },
          },
        },
        { upsert: true }
      );
    } catch (err) {
      if (err.code !== 11000) throw err; // duplicate upsert race => stale, safe to ignore
    }

    // 3. Risk dashboard: one doc per production, always current; consumers filter on atRisk.
    await applyVersioned({
      coll: collections.production_risk_dashboard,
      id, incomingVersion: v,
      doc: {
        animeId: doc.animeId, animeTitle: doc.animeTitle, season: doc.season, episode: doc.episode,
        studioName: doc.studioName, currentStage: doc.currentStage, status: doc.status,
        stageState: doc.stageState, blockerReason: doc.blockerReason, atRisk: doc.atRisk,
        blockedSinceUtc: s.status === 'BLOCKED' ? (s.blockedSinceUtc || env.occurredAtUtc) : null,
        progressPercent: doc.progressPercent,
      },
      failures, logger, messageId: env.messageId, messageType: env.messageType,
    });

    // 4. Studio workload: recompute the affected studio's rollup from the dashboard
    //    collection (idempotent by construction — derived, not incremented).
    if (doc.studioId) {
      const [agg] = await collections.episode_production_dashboard.aggregate([
        { $match: { studioId: doc.studioId } },
        {
          $group: {
            _id: '$studioId',
            studioName: { $last: '$studioName' },
            total: { $sum: 1 },
            active: { $sum: { $cond: [{ $eq: ['$status', 'ACTIVE'] }, 1, 0] } },
            blocked: { $sum: { $cond: [{ $eq: ['$status', 'BLOCKED'] }, 1, 0] } },
            completed: { $sum: { $cond: [{ $eq: ['$status', 'COMPLETED'] }, 1, 0] } },
            avgProgress: { $avg: '$progressPercent' },
            byStage: { $push: '$currentStage' },
          },
        },
      ]).toArray();
      if (agg) {
        const stageCounts = {};
        for (const st of agg.byStage) stageCounts[st] = (stageCounts[st] || 0) + 1;
        await collections.studio_workload_dashboard.updateOne(
          { _id: agg._id },
          {
            $set: {
              studioName: agg.studioName, total: agg.total, active: agg.active,
              blocked: agg.blocked, completed: agg.completed,
              avgProgress: Math.round(agg.avgProgress || 0), byStage: stageCounts,
              lastUpdatedAtUtc: new Date().toISOString(),
            },
          },
          { upsert: true }
        );
      }
    }

    // 5. Cross-context detail view: per-production guard inside the productions map.
    if (doc.animeId) {
      await applySubVersioned({
        coll: collections.anime_detail_view,
        id: doc.animeId,
        guardPath: `versions.production_${id.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
        incomingVersion: v,
        set: {
          [`productions.${id.replace(/[^a-zA-Z0-9_-]/g, '_')}`]: {
            productionId: id, episodeId: doc.episodeId, season: doc.season, episode: doc.episode,
            currentStage: doc.currentStage, stageState: doc.stageState, status: doc.status,
            progressPercent: doc.progressPercent, atRisk: doc.atRisk, studioName: doc.studioName,
          },
        },
        logger, messageType: env.messageType,
      });
    }
  },
};
