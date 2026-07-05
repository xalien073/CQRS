// Catalog projection consumer: catalog.# -> anime_catalog_view + catalog part of anime_detail_view.
// Payloads are full AnimeTitle snapshots.

const { QUEUES } = require('../shared/topology');
const { applyVersioned, applySubVersioned } = require('../lib/versioned');

function toCatalogViewDoc(env) {
  const s = env.payload;
  return {
    titleEnglish: s.titleEnglish,
    titleJapanese: s.titleJapanese || null,
    synopsis: s.synopsis || null,
    genres: s.genres || [],
    demographic: s.demographic || null,
    studio: { id: s.studioId || null, name: s.studioName || null },
    premiereYear: s.premiereYear || null,
    rating: s.rating || null,
    posterUrl: s.posterUrl || null,
    heroImageUrl: s.heroImageUrl || null,
    status: s.status,
    seasonCount: (s.seasons || []).length,
    episodeCount: (s.seasons || []).reduce((n, se) => n + (se.episodes || []).length, 0),
    seasons: (s.seasons || []).map((se) => ({
      seasonNumber: se.seasonNumber,
      cour: se.cour || null,
      plannedEpisodes: se.plannedEpisodes || null,
      episodeCount: (se.episodes || []).length,
    })),
    lastEventType: env.messageType,
    correlationId: env.correlationId,
  };
}

module.exports = {
  consumerName: 'projection.catalog',
  queue: QUEUES.projectionCatalog.name,

  async handle(env, { collections, failures, logger }) {
    const id = env.aggregateId;

    await applyVersioned({
      coll: collections.anime_catalog_view,
      id,
      incomingVersion: env.aggregateVersion,
      doc: toCatalogViewDoc(env),
      failures, logger,
      messageId: env.messageId, messageType: env.messageType,
    });

    // Cross-context detail view: catalog owns the `catalog` subdocument + versions.catalog.
    await applySubVersioned({
      coll: collections.anime_detail_view,
      id,
      guardPath: 'versions.catalog',
      incomingVersion: env.aggregateVersion,
      set: { catalog: env.payload },
      logger, messageType: env.messageType,
    });
  },
};
