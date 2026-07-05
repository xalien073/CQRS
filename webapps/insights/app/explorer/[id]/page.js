'use client';

// Anime Detail — the cross-context anime_detail_view: catalog hero + per-episode
// production progress + localization matrix + upcoming releases, one document.

import { useParams } from 'next/navigation';
import { q, fmtDateTime } from '../../../lib/api';
import { usePoll, Poster, Pill, Kpi, ErrBox, Empty } from '../../../components/widgets';
import { C, Meter, MeterRows } from '../../../components/charts';

export default function AnimeDetailPage() {
  const { id } = useParams();
  const { data, error } = usePoll(() => q(`anime/${encodeURIComponent(id)}`), 6000, [id]);

  if (error) return <ErrBox error={error} />;
  if (!data) return <Empty>Loading detail projection…</Empty>;

  const cat = data.catalog || {};
  const roll = data.rollups || {};
  const productions = Object.values(data.productions || {})
    .sort((a, b) => (a.season - b.season) || (a.episode - b.episode));
  const localizations = Object.values(data.localizations || {})
    .sort((a, b) => a.episodeId.localeCompare(b.episodeId) || a.language.localeCompare(b.language));

  return (
    <>
      <div className="hero">
        <div className="bg" style={{ backgroundImage: `url(${cat.heroImageUrl || cat.posterUrl || ''})` }} />
        <div className="shade" />
        <div className="inner">
          <Poster src={cat.posterUrl} title={cat.titleEnglish} className="hposter" />
          <div>
            <h1>{cat.titleEnglish}</h1>
            {cat.titleJapanese && <div className="jp">{cat.titleJapanese}</div>}
            <div className="metarow">
              <Pill v={cat.status} />
              {(cat.genres || []).map((g) => <span className="pill gray" key={g}>{g}</span>)}
            </div>
            <div className="metarow muted">
              {cat.studioName && <span>🏢 {cat.studioName}</span>}
              {cat.premiereYear && <span>📅 {cat.premiereYear}</span>}
              {cat.rating != null && <span>★ {cat.rating}</span>}
              {cat.demographic && <span>{cat.demographic}</span>}
              <span>{(cat.seasons || []).length} season(s)</span>
            </div>
            {cat.synopsis && <div className="synopsis">{cat.synopsis}</div>}
          </div>
        </div>
      </div>

      <div className="kpis">
        <Kpi n={roll.production?.totalEpisodesInProduction} l="Episodes in production" tone="violet" />
        <Kpi n={roll.production?.activeEpisodes} l="Active" />
        <Kpi n={roll.production?.blockedEpisodes} l="Blocked" tone={roll.production?.blockedEpisodes ? 'danger' : 'ok'} />
        <Kpi n={roll.production?.completedEpisodes} l="Completed" tone="ok" />
        <Kpi n={roll.production?.averageCompletionPercentage != null ? `${roll.production.averageCompletionPercentage}%` : null} l="Avg completion" />
      </div>

      <div className="grid cols2">
        <div className="card">
          <h2>Episode production progress</h2>
          {productions.length === 0 ? <Empty>No episodes in production yet.</Empty> : (
            <table className="tbl">
              <thead><tr><th>Episode</th><th>Stage</th><th style={{ width: '30%' }}>Progress</th><th>Studio</th></tr></thead>
              <tbody>
                {productions.map((p) => (
                  <tr key={p.productionId}>
                    <td>S{p.season}E{p.episode}</td>
                    <td><Pill v={p.status === 'BLOCKED' ? 'BLOCKED' : p.currentStage} /></td>
                    <td>
                      <Meter pct={p.progressPercent} color={p.atRisk ? C.rose : C.violet} />
                      <span className="muted" style={{ fontSize: 11 }}>{p.progressPercent}%</span>
                    </td>
                    <td className="muted">{p.studioName || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div>
          <div className="card" style={{ marginBottom: 18 }}>
            <h2>Localization completion</h2>
            <MeterRows
              color={C.blue}
              items={Object.entries(roll.localization || {}).map(([lang, s]) => ({
                label: lang, pct: s.completionPercentage, detail: `${s.approved}/${s.total} approved`,
              }))}
            />
          </div>
          <div className="card">
            <h2>Upcoming releases</h2>
            {(roll.upcomingReleases || []).length === 0 ? <Empty>No approved upcoming releases.</Empty> : (
              <table className="tbl">
                <thead><tr><th>Episode</th><th>Territory</th><th>Platform</th><th>When</th></tr></thead>
                <tbody>
                  {roll.upcomingReleases.map((r) => (
                    <tr key={r.sagaId}>
                      <td>{r.episodeId?.split('-').pop()?.toUpperCase()}</td>
                      <td>{r.territory}</td>
                      <td className="muted">{r.platform}</td>
                      <td className="muted">{fmtDateTime(r.scheduledAtUtc)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      <div className="card" style={{ marginTop: 18 }}>
        <h2>Localization jobs</h2>
        {localizations.length === 0 ? <Empty>No localization jobs for this title yet.</Empty> : (
          <table className="tbl">
            <thead><tr><th>Episode</th><th>Language</th><th>Territory</th><th>Type</th><th>Vendor</th><th>State</th></tr></thead>
            <tbody>
              {localizations.map((l) => (
                <tr key={l.jobId}>
                  <td>{l.episodeId?.split('-').pop()?.toUpperCase()}</td>
                  <td>{l.language}</td>
                  <td>{l.territory}</td>
                  <td className="muted">{l.type}</td>
                  <td className="muted">{l.vendorName || '—'}</td>
                  <td><Pill v={l.state} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
