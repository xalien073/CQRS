// NEBULYNX seed-service — one-shot hydration through the COMMAND APIs (never the
// databases): every seeded fact flows write model -> outbox -> RabbitMQ ->
// projections, exactly like real traffic. Fixed Idempotency-Keys make the whole
// run replay-safe: re-running returns the stored responses instead of duplicating.

const { ANIME } = require('./data');

const URLS = {
  catalog: process.env.CATALOG_URL || 'http://localhost:3011',
  production: process.env.PRODUCTION_URL || 'http://localhost:3001',
  localization: process.env.LOCALIZATION_URL || 'http://localhost:3012',
  rights: process.env.RIGHTS_URL || 'http://localhost:3013',
  release: process.env.RELEASE_URL || 'http://localhost:3014',
  query: process.env.QUERY_URL || 'http://localhost:3002',
};

const STAGES = [
  'PLANNED', 'SCRIPTING', 'STORYBOARDING', 'KEY_ANIMATION', 'IN_BETWEEN_ANIMATION',
  'COLORING', 'COMPOSITING', 'VOICE_RECORDING', 'EDITING', 'QUALITY_CONTROL',
];

const pad2 = (n) => String(n).padStart(2, '0');
const epId = (animeId, s, e) => `${animeId}-s${pad2(s)}e${pad2(e)}`;
const daysFromNow = (d) => new Date(Date.now() + d * 86400000).toISOString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ok = 0, replayed = 0, failed = 0;

async function cmd(service, path, body, key) {
  const res = await fetch(`${URLS[service]}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': `seed:${key}`,
      'X-Correlation-Id': `seed:${key}`,
    },
    body: JSON.stringify(body || {}),
  });
  const json = await res.json().catch(() => ({}));
  if (res.ok) {
    if (json.status === 'ACCEPTED') ok += 1; else replayed += 1;
    return json;
  }
  failed += 1;
  console.warn(`[seed] ${service} ${path} -> ${res.status}: ${JSON.stringify(json).slice(0, 160)}`);
  return null;
}

async function waitForReady() {
  const targets = Object.entries(URLS);
  const deadline = Date.now() + 180000;
  for (const [name, base] of targets) {
    // eslint-disable-next-line no-constant-condition
    while (true) {
      try {
        const res = await fetch(`${base}/ready`);
        if (res.ok) { console.log(`[seed] ${name} ready`); break; }
      } catch { /* not up yet */ }
      if (Date.now() > deadline) throw new Error(`${name} never became ready`);
      await sleep(2000);
    }
  }
}

// ---------- 1. Catalog: titles, seasons, episodes --------------------------------

async function seedCatalog() {
  for (const a of ANIME) {
    const { studio, seasons, archiveAfterSeed, ...rest } = a;
    await cmd('catalog', '/api/anime-titles', {
      ...rest, studioId: studio.studioId, studioName: studio.studioName,
    }, `cat:${a.animeId}`);
    for (const s of seasons) {
      await cmd('catalog', `/api/anime-titles/${a.animeId}/seasons`, {
        seasonNumber: s.seasonNumber, cour: s.cour, plannedEpisodes: s.episodes,
      }, `cat:${a.animeId}:s${s.seasonNumber}`);
      for (let e = 1; e <= s.episodes; e++) {
        await cmd('catalog', `/api/anime-titles/${a.animeId}/seasons/${s.seasonNumber}/episodes`, {
          episodeNumber: e, title: `${a.titleEnglish} — Episode ${e}`,
        }, `cat:${a.animeId}:s${s.seasonNumber}e${e}`);
      }
    }
    if (a.archiveAfterSeed) {
      await cmd('catalog', `/api/anime-titles/${a.animeId}/archive`, {}, `cat:${a.animeId}:archive`);
    }
  }
  console.log('[seed] catalog done');
}

// ---------- 2. Production: varied pipeline states --------------------------------
// target: 'READY' | 'IN:<STAGE>' | 'BLOCKED:<STAGE>:<reason>' | 'REJECTED:<STAGE>:<reason>'

const PRODUCTION_PLAN = {
  'attack-on-titan': { 1: 'READY', 2: 'READY', 3: 'IN:EDITING', 4: 'BLOCKED:KEY_ANIMATION:Key animator shortage after schedule slip' },
  'demon-slayer': { 1: 'READY', 2: 'IN:COMPOSITING', 3: 'IN:SCRIPTING', 4: 'READY' },
  'jujutsu-kaisen': { 1: 'READY', 2: 'READY', 3: 'BLOCKED:COLORING:Color script revisions pending director sign-off', 4: 'IN:STORYBOARDING' },
  'frieren-beyond': { 1: 'READY', 2: 'IN:VOICE_RECORDING', 3: 'IN:KEY_ANIMATION', 4: 'REJECTED:QUALITY_CONTROL:QC found lip-sync drift in cut 042' },
  'one-piece': { 1: 'READY', 2: 'IN:IN_BETWEEN_ANIMATION', 3: 'IN:SCRIPTING', 4: 'READY' },
  'chainsaw-man': { 1: 'READY', 2: 'BLOCKED:VOICE_RECORDING:Recording studio double-booked', 3: 'IN:KEY_ANIMATION' },
  'spy-x-family': { 1: 'READY', 2: 'IN:EDITING', 3: 'READY' },
  'vinland-saga': { 1: 'READY', 2: 'IN:COLORING' },
  'fma-brotherhood': { 1: 'READY', 2: 'READY' },
  'steins-gate': { 1: 'READY' },
  'solo-leveling': { 1: 'IN:COMPOSITING', 2: 'REJECTED:EDITING:Editorial notes from ep director unresolved', 3: 'IN:SCRIPTING' },
  'bocchi-the-rock': { 1: 'IN:STORYBOARDING', 2: 'BLOCKED:SCRIPTING:Script rewrite ordered by series composition' },
};

async function driveStages(pid, keyBase, upToExclusive) {
  // Complete every stage before `upToExclusive` (SCRIPTING onward; PLANNED is implicit).
  for (let i = 1; i < upToExclusive; i++) {
    const stage = STAGES[i];
    await cmd('production', `/api/productions/${pid}/stages/${stage}/start`, {}, `${keyBase}:${stage}:start`);
    await cmd('production', `/api/productions/${pid}/stages/${stage}/complete`, {}, `${keyBase}:${stage}:done`);
  }
}

async function seedProduction() {
  for (const a of ANIME) {
    const plan = PRODUCTION_PLAN[a.animeId] || {};
    for (const [epNum, target] of Object.entries(plan)) {
      const e = Number(epNum);
      const eid = epId(a.animeId, 1, e);
      const pid = `prod-${eid}`;
      const keyBase = `prod:${eid}`;
      const started = await cmd('production', '/api/productions/start', {
        productionId: pid, animeId: a.animeId, episodeId: eid,
        animeTitle: a.titleEnglish, season: 1, episode: e,
      }, `${keyBase}:start`);
      if (!started) continue;
      await cmd('production', `/api/productions/${pid}/studio`, a.studio, `${keyBase}:studio`);

      const [kind, stage, reason] = target.split(':');
      if (kind === 'READY') {
        await driveStages(pid, keyBase, STAGES.length); // completes through QUALITY_CONTROL
        await cmd('production', `/api/productions/${pid}/delivery-ready`, {}, `${keyBase}:ready`);
      } else {
        const idx = STAGES.indexOf(stage);
        await driveStages(pid, keyBase, idx);
        await cmd('production', `/api/productions/${pid}/stages/${stage}/start`, {}, `${keyBase}:${stage}:start`);
        if (kind === 'BLOCKED') {
          await cmd('production', `/api/productions/${pid}/blockers`, { reason }, `${keyBase}:block`);
        } else if (kind === 'REJECTED') {
          await cmd('production', `/api/productions/${pid}/stages/${stage}/reject`, { reason }, `${keyBase}:reject`);
        }
      }
    }
  }
  console.log('[seed] production done');
}

// ---------- 3. Localization: jobs across the whole state machine -----------------

const VENDORS = [
  { vendorId: 'vnd-tokyotl', vendorName: 'Tokyo Translation Lab' },
  { vendorId: 'vnd-globalsub', vendorName: 'GlobalSub Media' },
  { vendorId: 'vnd-dubworks', vendorName: 'DubWorks International' },
  { vendorId: 'vnd-lingua', vendorName: 'LinguaWave Studios' },
];

// How far to drive a job toward APPROVED (7 = fully approved).
const STATE_STEPS = {
  REQUESTED: 0, ASSIGNED: 1, TRANSLATION_IN_PROGRESS: 2, TRANSLATION_REVIEW: 3,
  PRODUCTION: 5, LOCALIZATION_QC: 6, APPROVED: 7,
};

async function driveJob(eid, language, territory, type, targetState, vendorIdx) {
  const jobKey = `loc:${eid}:${language}:${territory}:${type}`;
  const created = await cmd('localization', '/api/localizations', {
    episodeId: eid, animeId: eid.split('-s')[0], language, territory, type,
    requestedBy: 'seed-service',
  }, jobKey);
  if (!created) return;
  const jobId = created.aggregateId;
  const steps = STATE_STEPS[targetState] ?? 0;
  const seq = [
    ['assign-vendor', VENDORS[vendorIdx % VENDORS.length]],
    ['start-translation', {}],
    ['submit-translation', {}],
    ['approve-translation', {}],
    [type === 'SUB' ? 'start-subtitles' : 'start-dub', {}],
    ['submit-qc', {}],
    ['approve', {}],
  ];
  for (let i = 0; i < steps; i++) {
    const [action, body] = seq[i];
    await cmd('localization', `/api/localizations/${jobId}/${action}`, body, `${jobKey}:${action}`);
  }
}

// (episode, language, territory, type) tuples the release sagas depend on are APPROVED.
const LOCALIZATION_PLAN = [];
{
  const readyEps = [];
  for (const a of ANIME) {
    const plan = PRODUCTION_PLAN[a.animeId] || {};
    for (const [epNum, target] of Object.entries(plan)) {
      if (target === 'READY') readyEps.push(epId(a.animeId, 1, Number(epNum)));
    }
  }
  const frenchStates = ['TRANSLATION_IN_PROGRESS', 'TRANSLATION_REVIEW', 'LOCALIZATION_QC', 'APPROVED'];
  const germanStates = ['REQUESTED', 'PRODUCTION', 'APPROVED'];
  readyEps.forEach((eid, i) => {
    LOCALIZATION_PLAN.push([eid, 'English', 'NA', 'SUB', 'APPROVED', i]);
    LOCALIZATION_PLAN.push([eid, 'English', 'EU', 'SUB', 'APPROVED', i + 1]);
    LOCALIZATION_PLAN.push([eid, 'Spanish', 'LATAM', 'SUB', i % 2 === 0 ? 'APPROVED' : 'LOCALIZATION_QC', i + 2]);
    LOCALIZATION_PLAN.push([eid, 'French', 'EU', 'SUB', frenchStates[i % frenchStates.length], i + 3]);
    if (i % 2 === 0) LOCALIZATION_PLAN.push([eid, 'German', 'EU', 'DUB', germanStates[i % germanStates.length], i]);
    if (i % 3 === 0) LOCALIZATION_PLAN.push([eid, 'Portuguese', 'LATAM', 'DUB', 'ASSIGNED', i + 1]);
  });
  // A few requests on episodes still deep in production (realistic early asks).
  LOCALIZATION_PLAN.push([epId('solo-leveling', 1, 1), 'English', 'NA', 'SUB', 'REQUESTED', 0]);
  LOCALIZATION_PLAN.push([epId('bocchi-the-rock', 1, 1), 'English', 'NA', 'SUB', 'REQUESTED', 1]);
}

async function seedLocalization() {
  for (const [eid, lang, terr, type, state, v] of LOCALIZATION_PLAN) {
    await driveJob(eid, lang, terr, type, state, v);
  }
  console.log(`[seed] localization done (${LOCALIZATION_PLAN.length} jobs)`);
}

// ---------- 4. Rights: license windows incl. expiring + exclusive ----------------

const LICENSES = [
  // [id, animeId, licensee, territory, channel, startDays, endDays, exclusive]
  ['lic-aot-na-svod', 'attack-on-titan', 'Crunchyroll', 'NA', 'SVOD', -400, 365, true],
  ['lic-aot-eu-svod', 'attack-on-titan', 'Crunchyroll EMEA', 'EU', 'SVOD', -400, 25, false], // expiring <30d
  ['lic-aot-jp-tv', 'attack-on-titan', 'NHK General', 'JP', 'TV', -700, 700, false],
  ['lic-ds-na-svod', 'demon-slayer', 'Crunchyroll', 'NA', 'SVOD', -200, 400, false],
  ['lic-ds-eu-svod', 'demon-slayer', 'Netflix EMEA', 'EU', 'SVOD', -200, 500, false],
  ['lic-ds-latam-avod', 'demon-slayer', 'Pluto TV LATAM', 'LATAM', 'AVOD', -100, 80, false], // expiring <90d
  ['lic-jjk-na-svod', 'jujutsu-kaisen', 'Crunchyroll', 'NA', 'SVOD', -300, 300, false],
  ['lic-jjk-eu-svod', 'jujutsu-kaisen', 'Netflix EMEA', 'EU', 'SVOD', -300, 20, false], // expiring <30d
  ['lic-frieren-latam-svod', 'frieren-beyond', 'Netflix LATAM', 'LATAM', 'SVOD', -60, 600, true],
  ['lic-frieren-na-svod', 'frieren-beyond', 'Crunchyroll', 'NA', 'SVOD', -60, 600, false],
  ['lic-op-na-svod', 'one-piece', 'Netflix US', 'NA', 'SVOD', -900, 900, false],
  ['lic-op-sea-tv', 'one-piece', 'Animax Asia', 'SEA', 'TV', -900, 60, false], // expiring <90d
  ['lic-csm-na-svod', 'chainsaw-man', 'Crunchyroll', 'NA', 'SVOD', -150, 450, false],
  ['lic-csm-eu-avod', 'chainsaw-man', 'RTL+ Germany', 'EU', 'AVOD', -150, 450, false],
  ['lic-sxf-na-svod', 'spy-x-family', 'Crunchyroll', 'NA', 'SVOD', -250, 350, false],
  ['lic-sxf-eu-svod', 'spy-x-family', 'Netflix EMEA', 'EU', 'SVOD', -250, 85, false], // expiring <90d
  ['lic-vs-eu-svod', 'vinland-saga', 'Netflix EMEA', 'EU', 'SVOD', -300, 500, false],
  ['lic-vs-na-svod', 'vinland-saga', 'Prime Video US', 'NA', 'SVOD', -300, 500, false],
  ['lic-fma-na-svod', 'fma-brotherhood', 'Crunchyroll', 'NA', 'SVOD', -1000, 800, false],
  ['lic-fma-eu-tv', 'fma-brotherhood', 'ProSieben MAXX', 'EU', 'TV', -1000, 15, false], // expiring <30d
  ['lic-sg-na-svod', 'steins-gate', 'Crunchyroll', 'NA', 'SVOD', -800, 200, false],
  ['lic-sl-na-svod', 'solo-leveling', 'Crunchyroll', 'NA', 'SVOD', -30, 700, false],
  ['lic-sl-sea-svod', 'solo-leveling', 'Netflix SEA', 'SEA', 'SVOD', -30, 700, false],
  ['lic-btr-jp-tv', 'bocchi-the-rock', 'Tokyo MX', 'JP', 'TV', -500, 400, false],
  ['lic-btr-na-svod', 'bocchi-the-rock', 'Crunchyroll', 'NA', 'SVOD', -500, 45, false], // expiring <90d
];

async function seedRights() {
  const byAnime = Object.fromEntries(ANIME.map((a) => [a.animeId, a.titleEnglish]));
  for (const [licenseId, animeId, licensee, territory, channel, s, e, exclusive] of LICENSES) {
    await cmd('rights', '/api/licenses', {
      licenseId, animeId, animeTitle: byAnime[animeId], licensee, territory, channel,
      windowStartUtc: daysFromNow(s), windowEndUtc: daysFromNow(e), exclusive,
    }, `rights:${licenseId}`);
  }
  // A little lifecycle variety.
  await cmd('rights', '/api/licenses/lic-sg-na-svod/suspend', { reason: 'Contract renegotiation with licensor' }, 'rights:lic-sg-na-svod:suspend');
  await cmd('rights', '/api/licenses/lic-btr-jp-tv/revoke', { reason: 'Broadcast agreement terminated early' }, 'rights:lic-btr-jp-tv:revoke');
  console.log(`[seed] rights done (${LICENSES.length} licenses)`);
}

// ---------- 5. Releases: sagas exercising approval AND rejection -----------------

const RELEASES = [
  // [key, animeId, ep, territory, platform, channel, language, daysOut]  -> expected outcome
  ['rel-aot-e1-na', 'attack-on-titan', 1, 'NA', 'Crunchyroll', 'SVOD', 'English', 6],   // APPROVED
  ['rel-jjk-e1-na', 'jujutsu-kaisen', 1, 'NA', 'Crunchyroll', 'SVOD', 'English', 9],    // APPROVED
  ['rel-frieren-e1-latam', 'frieren-beyond', 1, 'LATAM', 'Netflix', 'SVOD', 'Spanish', 12], // APPROVED
  ['rel-fma-e1-na', 'fma-brotherhood', 1, 'NA', 'Crunchyroll', 'SVOD', 'English', 15],  // APPROVED
  ['rel-ds-e1-eu', 'demon-slayer', 1, 'EU', 'Netflix', 'SVOD', 'English', 18],          // APPROVED
  ['rel-csm-e3-na', 'chainsaw-man', 3, 'NA', 'Crunchyroll', 'SVOD', 'English', 8],      // REJECTED: not delivery-ready
  ['rel-vs-e1-eu', 'vinland-saga', 1, 'EU', 'Netflix', 'SVOD', 'German', 11],           // REJECTED: dub not approved
  ['rel-sxf-e1-jp', 'spy-x-family', 1, 'JP', 'Toho Cinemas', 'THEATRICAL', 'English', 20], // REJECTED: no theatrical license
];

async function seedReleases() {
  const byAnime = Object.fromEntries(ANIME.map((a) => [a.animeId, a.titleEnglish]));
  for (const [key, animeId, ep, territory, platform, channel, language, daysOut] of RELEASES) {
    await cmd('release', '/api/releases/schedule', {
      sagaId: `saga-${key}`, releaseRequestId: key,
      animeId, episodeId: epId(animeId, 1, ep), animeTitle: byAnime[animeId],
      territory, platform, channel, language, scheduledAtUtc: daysFromNow(daysOut),
    }, `release:${key}`);
  }
  console.log(`[seed] releases done (${RELEASES.length} sagas)`);
}

// ---------- 6. Convergence check --------------------------------------------------

async function waitForConvergence() {
  const deadline = Date.now() + 120000;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      const [anime, sagas] = await Promise.all([
        fetch(`${URLS.query}/api/anime?pageSize=1`).then((r) => r.json()),
        fetch(`${URLS.query}/api/sagas/releases`).then((r) => r.json()),
      ]);
      const settled = (sagas.items || []).filter((s) => s.sagaStatus !== 'IN_PROGRESS' && s.sagaStatus !== 'STARTED').length;
      console.log(`[seed] convergence: ${anime.total || 0}/${ANIME.length} titles, ${settled}/${RELEASES.length} sagas settled`);
      if ((anime.total || 0) >= ANIME.length && settled >= RELEASES.length) return true;
    } catch (err) {
      console.warn(`[seed] convergence check failed: ${err.message}`);
    }
    if (Date.now() > deadline) { console.warn('[seed] convergence timed out (read models still catching up)'); return false; }
    await sleep(3000);
  }
}

(async () => {
  console.log('[seed] waiting for services…');
  await waitForReady();
  await seedCatalog();
  await seedProduction();
  await seedLocalization();
  await seedRights();
  await seedReleases();
  await waitForConvergence();
  console.log(`[seed] DONE — accepted=${ok} replayed=${replayed} failed=${failed}`);
  process.exit(0); // non-fatal even with partial failures: the demo stays usable
})().catch((err) => {
  console.error('[seed] fatal:', err);
  process.exit(1);
});
