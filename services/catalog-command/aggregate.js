// AnimeTitle aggregate — pure domain behavior (no infrastructure).
// One aggregate owns its seasons/episodes so uniqueness invariants stay local.
// Each method returns { state, eventType } or throws DomainError / ConcurrencyError.

const { DomainError, ConcurrencyError } = require('./shared/errors');

const STATUSES = ['ANNOUNCED', 'IN_PRODUCTION', 'AIRING', 'COMPLETED', 'CANCELLED', 'ARCHIVED'];

function assertVersion(state, expectedVersion) {
  if (expectedVersion !== undefined && expectedVersion !== null && expectedVersion !== state.version) {
    throw new ConcurrencyError(`Stale aggregate version: expected ${expectedVersion}, current ${state.version}`);
  }
}

const pad2 = (n) => String(n).padStart(2, '0');
const episodeIdFor = (animeId, seasonNumber, episodeNumber) =>
  `${animeId}-s${pad2(seasonNumber)}e${pad2(episodeNumber)}`;

function findSeason(state, seasonNumber) {
  return state.seasons.find((s) => s.seasonNumber === Number(seasonNumber));
}

// --- Command behaviors ---

function createAnimeTitle({
  animeId, titleEnglish, titleJapanese, synopsis, genres, demographic,
  studioId, studioName, premiereYear, rating, posterUrl, heroImageUrl, status,
}) {
  if (!animeId || !titleEnglish) throw new DomainError('animeId and titleEnglish are required');
  if (status && !STATUSES.includes(status)) throw new DomainError(`Unknown status: ${status}`);
  const state = {
    animeId,
    titleEnglish,
    titleJapanese: titleJapanese || null,
    synopsis: synopsis || null,
    genres: Array.isArray(genres) ? genres : [],
    demographic: demographic || null,
    studioId: studioId || null,
    studioName: studioName || null,
    premiereYear: premiereYear != null ? Number(premiereYear) : null,
    rating: rating != null ? Number(rating) : null,
    posterUrl: posterUrl || null,
    heroImageUrl: heroImageUrl || null,
    status: status || 'ANNOUNCED',
    seasons: [],
    version: 1,
  };
  return { state, eventType: 'AnimeTitleCreated' };
}

function updateAnimeMetadata(state, { patch, expectedVersion }) {
  assertVersion(state, expectedVersion);
  if (state.status === 'ARCHIVED') throw new DomainError('Archived titles cannot be modified');
  const allowed = ['titleEnglish', 'titleJapanese', 'synopsis', 'genres', 'demographic',
    'studioId', 'studioName', 'premiereYear', 'rating', 'posterUrl', 'heroImageUrl', 'status'];
  const next = { ...state, version: state.version + 1 };
  for (const key of allowed) {
    if (patch[key] !== undefined) next[key] = patch[key];
  }
  if (patch.status && !['ANNOUNCED', 'IN_PRODUCTION', 'AIRING', 'COMPLETED'].includes(patch.status)) {
    throw new DomainError('Status changes to CANCELLED/ARCHIVED must use their dedicated commands');
  }
  return { state: next, eventType: 'AnimeMetadataUpdated' };
}

function createSeason(state, { seasonNumber, cour, plannedEpisodes, expectedVersion }) {
  assertVersion(state, expectedVersion);
  if (state.status === 'ARCHIVED') throw new DomainError('Archived titles cannot accept new seasons');
  if (state.status === 'CANCELLED') throw new DomainError('Cancelled titles cannot accept new seasons');
  const n = Number(seasonNumber);
  if (!Number.isInteger(n) || n < 1) throw new DomainError('seasonNumber must be a positive integer');
  if (findSeason(state, n)) throw new DomainError(`Season ${n} already exists`);
  const season = {
    seasonNumber: n,
    cour: cour || null,
    plannedEpisodes: plannedEpisodes != null ? Number(plannedEpisodes) : null,
    episodes: [],
  };
  const next = {
    ...state,
    seasons: [...state.seasons, season].sort((a, b) => a.seasonNumber - b.seasonNumber),
    version: state.version + 1,
  };
  return { state: next, eventType: 'SeasonCreated' };
}

function addEpisode(state, { seasonNumber, episodeNumber, title, synopsis, expectedVersion }) {
  assertVersion(state, expectedVersion);
  if (state.status === 'ARCHIVED') throw new DomainError('Archived titles cannot accept new episodes');
  if (state.status === 'CANCELLED') throw new DomainError('Cancelled titles cannot accept new episodes');
  const season = findSeason(state, seasonNumber);
  if (!season) throw new DomainError(`Season ${seasonNumber} does not exist`);
  const e = Number(episodeNumber);
  if (!Number.isInteger(e) || e < 1) throw new DomainError('episodeNumber must be a positive integer');
  if (season.episodes.some((ep) => ep.episodeNumber === e)) {
    throw new DomainError(`Episode ${e} already exists in season ${season.seasonNumber}`);
  }
  const episode = {
    episodeId: episodeIdFor(state.animeId, season.seasonNumber, e),
    episodeNumber: e,
    title: title || `Episode ${e}`,
    synopsis: synopsis || null,
  };
  const nextSeason = {
    ...season,
    episodes: [...season.episodes, episode].sort((a, b) => a.episodeNumber - b.episodeNumber),
  };
  const next = {
    ...state,
    seasons: state.seasons.map((s) => (s.seasonNumber === nextSeason.seasonNumber ? nextSeason : s)),
    version: state.version + 1,
  };
  return { state: next, eventType: 'EpisodeAdded' };
}

function renameEpisode(state, { seasonNumber, episodeNumber, title, expectedVersion }) {
  assertVersion(state, expectedVersion);
  if (!title) throw new DomainError('title is required');
  const season = findSeason(state, seasonNumber);
  if (!season) throw new DomainError(`Season ${seasonNumber} does not exist`);
  const episode = season.episodes.find((ep) => ep.episodeNumber === Number(episodeNumber));
  if (!episode) throw new DomainError(`Episode ${episodeNumber} does not exist in season ${seasonNumber}`);
  const nextSeason = {
    ...season,
    episodes: season.episodes.map((ep) =>
      ep.episodeNumber === episode.episodeNumber ? { ...ep, title } : ep
    ),
  };
  const next = {
    ...state,
    seasons: state.seasons.map((s) => (s.seasonNumber === nextSeason.seasonNumber ? nextSeason : s)),
    version: state.version + 1,
  };
  return { state: next, eventType: 'EpisodeRenamed' };
}

function cancelAnimeTitle(state, { reason, expectedVersion }) {
  assertVersion(state, expectedVersion);
  if (state.status === 'ARCHIVED') throw new DomainError('Archived titles cannot be cancelled');
  if (state.status === 'CANCELLED') throw new DomainError('Title is already cancelled');
  const next = { ...state, status: 'CANCELLED', cancelReason: reason || null, version: state.version + 1 };
  return { state: next, eventType: 'AnimeTitleCancelled' };
}

function archiveAnimeTitle(state, { expectedVersion }) {
  assertVersion(state, expectedVersion);
  if (state.status === 'ARCHIVED') throw new DomainError('Title is already archived');
  const next = { ...state, status: 'ARCHIVED', version: state.version + 1 };
  return { state: next, eventType: 'AnimeTitleArchived' };
}

module.exports = {
  createAnimeTitle,
  updateAnimeMetadata,
  createSeason,
  addEpisode,
  renameEpisode,
  cancelAnimeTitle,
  archiveAnimeTitle,
};
