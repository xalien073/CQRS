'use client';

// Executive Dashboard — the portfolio view, driven entirely by the
// executive_portfolio_dashboard projection (+ production summary rollup).

import { q, fmtDateTime } from '../lib/api';
import { usePoll, Kpi, Pill, ErrBox, Empty } from '../components/widgets';
import { C, STATUS_COLORS, HBars, StackedBar, MeterRows } from '../components/charts';

const STAGE_ORDER = [
  'PLANNED', 'SCRIPTING', 'STORYBOARDING', 'KEY_ANIMATION', 'IN_BETWEEN_ANIMATION',
  'COLORING', 'COMPOSITING', 'VOICE_RECORDING', 'EDITING', 'QUALITY_CONTROL',
  'DELIVERY_READY', 'COMPLETED',
];

export default function ExecutivePage() {
  const { data, error } = usePoll(async () => {
    const [exec, summary] = await Promise.all([
      q('dashboards/executive').catch((e) => (e.status === 404 ? null : Promise.reject(e))),
      q('dashboards/production-summary'),
    ]);
    return { exec, summary };
  }, 8000);

  const exec = data?.exec;
  const summary = data?.summary;

  return (
    <>
      <div className="pagehead">
        <h1>Executive Dashboard</h1>
        <span className="sub">
          Portfolio state across catalog, production, localization, rights &amp; releases
          {exec?.lastUpdatedAtUtc && <> · recomputed {fmtDateTime(exec.lastUpdatedAtUtc)}</>}
        </span>
      </div>
      <ErrBox error={error} />

      <div className="kpis">
        <Kpi n={exec?.totalTitles} l="Anime titles" tone="violet" />
        <Kpi n={exec?.production?.totalEpisodes} l="Episodes in production" />
        <Kpi n={exec?.production?.byStatus?.BLOCKED || 0} l="Blocked episodes" tone={exec?.production?.byStatus?.BLOCKED ? 'danger' : 'ok'} />
        <Kpi n={exec?.production?.averageProgressPercent != null ? `${exec.production.averageProgressPercent}%` : null} l="Avg active progress" tone="ok" />
        <Kpi n={exec?.releases?.next30Days} l="Releases next 30 days" />
        <Kpi n={exec?.rights?.expiringWithin30Days} l="Rights expiring 30d" tone={exec?.rights?.expiringWithin30Days ? 'warn' : ''} />
      </div>

      {!exec && !error && <Empty>Executive projection not built yet — it appears after the first domain event flows through.</Empty>}

      <div className="grid cols2e">
        <div className="card">
          <h2>Titles by lifecycle status</h2>
          <div className="cardsub">Share of the catalog in each state</div>
          <StackedBar segments={Object.entries(exec?.titlesByStatus || {}).map(([label, value]) => ({
            label, value, color: STATUS_COLORS[label] || C.violet,
          }))} />
        </div>

        <div className="card">
          <h2>Release saga outcomes</h2>
          <div className="cardsub">Every scheduled release runs a 3-way verification saga</div>
          <StackedBar segments={Object.entries(exec?.releases?.sagasByStatus || {}).map(([label, value]) => ({
            label: label.replace(/_/g, ' '), value, color: STATUS_COLORS[label] || C.violet,
          }))} />
        </div>

        <div className="card">
          <h2>Production pipeline by stage</h2>
          <div className="cardsub">Episode count at each production stage</div>
          <HBars
            color={C.violet}
            items={STAGE_ORDER.filter((s) => summary?.byStage?.[s]).map((s) => ({
              label: s.replace(/_/g, ' '), value: summary.byStage[s],
            }))}
          />
        </div>

        <div className="card">
          <h2>Localization completion by language</h2>
          <div className="cardsub">Approved jobs as a share of all jobs per language</div>
          <MeterRows
            color={C.blue}
            items={Object.entries(exec?.localization?.byLanguage || {}).map(([lang, s]) => ({
              label: lang, pct: s.completionPercentage, detail: `${s.approved}/${s.total} approved`,
            })).sort((a, b) => b.pct - a.pct)}
          />
        </div>
      </div>

      <div className="card" style={{ marginTop: 18 }}>
        <h2>Top blocked productions</h2>
        {(exec?.production?.topBlocked || []).length === 0 ? (
          <Empty>Nothing blocked right now.</Empty>
        ) : (
          <table className="tbl">
            <thead><tr><th>Anime</th><th>Episode</th><th>Stage</th><th>Blocker</th></tr></thead>
            <tbody>
              {exec.production.topBlocked.map((b, i) => (
                <tr key={i}>
                  <td>{b.animeTitle}</td>
                  <td>S{b.season}E{b.episode}</td>
                  <td><Pill v={b.currentStage} /></td>
                  <td className="muted">{b.blockerReason || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
