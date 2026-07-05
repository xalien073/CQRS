// Executive portfolio consumer: '#' on its own queue -> executive_portfolio_dashboard.
// Instead of fragile incremental counters, every event schedules a debounced recompute
// from the other read models — idempotent by construction and self-healing under
// duplicates, replays and out-of-order delivery.

const { QUEUES } = require('../shared/topology');

let recomputeTimer = null;
let pending = false;

async function recompute(collections, logger) {
  const [catalog, prodByStatus, prodTotal, locStats, rightsStats, upcoming, sagas] = await Promise.all([
    collections.anime_catalog_view.aggregate([
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]).toArray(),
    collections.episode_production_dashboard.aggregate([
      { $group: { _id: '$status', count: { $sum: 1 }, avgProgress: { $avg: '$progressPercent' } } },
    ]).toArray(),
    collections.episode_production_dashboard.countDocuments({}),
    collections.localization_progress_view.aggregate([
      { $group: { _id: '$language', total: { $sum: 1 }, approved: { $sum: { $cond: ['$approved', 1, 0] } } } },
    ]).toArray(),
    collections.rights_expiration_dashboard.aggregate([
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]).toArray(),
    collections.upcoming_releases_view.countDocuments({ scheduledAtUtc: { $gte: new Date().toISOString() } }),
    collections.release_saga_dashboard.aggregate([
      { $group: { _id: '$sagaStatus', count: { $sum: 1 } } },
    ]).toArray(),
  ]);

  const now = Date.now();
  const soonCutoff = (days) => new Date(now + days * 86400000).toISOString();
  const [expiring30, expiring90, releases7, releases30, blockedList] = await Promise.all([
    collections.rights_expiration_dashboard.countDocuments({ status: 'ACTIVE', windowEndUtc: { $lte: soonCutoff(30) } }),
    collections.rights_expiration_dashboard.countDocuments({ status: 'ACTIVE', windowEndUtc: { $lte: soonCutoff(90) } }),
    collections.upcoming_releases_view.countDocuments({ scheduledAtUtc: { $gte: new Date().toISOString(), $lte: soonCutoff(7) } }),
    collections.upcoming_releases_view.countDocuments({ scheduledAtUtc: { $gte: new Date().toISOString(), $lte: soonCutoff(30) } }),
    collections.episode_production_dashboard.find({ status: 'BLOCKED' })
      .project({ animeTitle: 1, season: 1, episode: 1, blockerReason: 1, currentStage: 1 })
      .limit(10).toArray(),
  ]);

  const statusMap = (rows) => Object.fromEntries(rows.map((r) => [r._id, r.count]));
  const prodActive = prodByStatus.find((r) => r._id === 'ACTIVE');

  const doc = {
    titlesByStatus: statusMap(catalog),
    totalTitles: catalog.reduce((n, r) => n + r.count, 0),
    production: {
      totalEpisodes: prodTotal,
      byStatus: statusMap(prodByStatus),
      averageProgressPercent: prodActive ? Math.round(prodActive.avgProgress || 0) : 0,
      topBlocked: blockedList,
    },
    localization: {
      byLanguage: Object.fromEntries(locStats.map((r) => [r._id, {
        total: r.total, approved: r.approved,
        completionPercentage: r.total ? Math.round((r.approved / r.total) * 100) : 0,
      }])),
    },
    rights: {
      byStatus: statusMap(rightsStats),
      expiringWithin30Days: expiring30,
      expiringWithin90Days: expiring90,
    },
    releases: {
      upcomingTotal: upcoming,
      next7Days: releases7,
      next30Days: releases30,
      sagasByStatus: statusMap(sagas),
    },
    lastUpdatedAtUtc: new Date().toISOString(),
  };

  await collections.executive_portfolio_dashboard.updateOne(
    { _id: 'portfolio' }, { $set: doc }, { upsert: true }
  );
  logger.info('Executive portfolio recomputed');
}

module.exports = {
  consumerName: 'projection.executive',
  queue: QUEUES.projectionExecutive.name,

  async handle(env, { collections, logger }) {
    // Debounce: bursts of events collapse into one recompute ~1s later. The message is
    // ACKed immediately (recompute is derived state; the next event re-triggers it).
    pending = true;
    if (recomputeTimer) return;
    recomputeTimer = setTimeout(async function run() {
      recomputeTimer = null;
      if (!pending) return;
      pending = false;
      try {
        await recompute(collections, logger);
      } catch (err) {
        logger.error('Executive recompute failed (will retry on next event)', { err: err.message });
      }
      if (pending) recomputeTimer = setTimeout(run, 1000);
    }, 1000);
  },
};
