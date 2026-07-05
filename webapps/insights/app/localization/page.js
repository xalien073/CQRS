'use client';

// Localization Tracker — job pipeline over localization_progress_view with the
// per-language completion rollup from the executive projection.

import { useState } from 'react';
import { q } from '../../lib/api';
import { usePoll, Kpi, Pill, ErrBox, Empty } from '../../components/widgets';
import { C, MeterRows } from '../../components/charts';

const STATES = ['REQUESTED', 'TRANSLATION_IN_PROGRESS', 'TRANSLATION_REVIEW', 'SUBTITLE_PRODUCTION', 'DUB_RECORDING', 'LOCALIZATION_QC', 'APPROVED'];
const LANGS = ['English', 'Spanish', 'Portuguese', 'French', 'German', 'Italian', 'Hindi', 'Arabic', 'Korean', 'Mandarin'];
const TYPES = ['SUB', 'DUB'];

export default function LocalizationPage() {
  const [f, setF] = useState({ state: '', language: '', type: '', page: 1 });
  const set = (k, v) => setF((p) => ({ ...p, [k]: v, page: k === 'page' ? v : 1 }));

  const { data, error } = usePoll(async () => {
    const params = new URLSearchParams({ page: String(f.page), pageSize: '20' });
    if (f.state) params.set('state', f.state);
    if (f.language) params.set('language', f.language);
    if (f.type) params.set('type', f.type);
    const [jobs, pendingQc, exec] = await Promise.all([
      q(`localizations?${params}`),
      q('localizations/pending-qc'),
      q('dashboards/executive').catch(() => null),
    ]);
    return { jobs, pendingQc, exec };
  }, 8000, [f]);

  const byLang = data?.exec?.localization?.byLanguage || {};
  const totals = Object.values(byLang).reduce((a, s) => ({ total: a.total + s.total, approved: a.approved + s.approved }), { total: 0, approved: 0 });
  const totalPages = data?.jobs ? Math.max(1, Math.ceil(data.jobs.total / 20)) : 1;

  return (
    <>
      <div className="pagehead">
        <h1>Localization Tracker</h1>
        <span className="sub">Subtitles &amp; dubs from request to QC approval</span>
      </div>
      <ErrBox error={error} />

      <div className="kpis">
        <Kpi n={totals.total || data?.jobs?.total} l="Total jobs" tone="violet" />
        <Kpi n={totals.approved} l="Approved" tone="ok" />
        <Kpi n={totals.total ? `${Math.round((totals.approved / totals.total) * 100)}%` : null} l="Overall completion" />
        <Kpi n={data?.pendingQc?.total} l="Awaiting QC" tone={data?.pendingQc?.total ? 'warn' : 'ok'} />
        <Kpi n={Object.keys(byLang).length} l="Languages" />
      </div>

      <div className="grid cols2">
        <div className="card">
          <h2>Completion by language</h2>
          <div className="cardsub">Approved share of all jobs per language</div>
          <MeterRows
            color={C.blue}
            items={Object.entries(byLang).map(([lang, s]) => ({
              label: lang, pct: s.completionPercentage, detail: `${s.approved}/${s.total} approved`,
            })).sort((a, b) => b.pct - a.pct)}
          />
        </div>

        <div className="card">
          <h2>Awaiting QC</h2>
          <div className="cardsub">Jobs sitting in LOCALIZATION_QC</div>
          {(data?.pendingQc?.items || []).length === 0 ? <Empty>QC queue is clear.</Empty> : (
            <table className="tbl">
              <thead><tr><th>Anime</th><th>Episode</th><th>Language</th><th>Type</th><th>Vendor</th></tr></thead>
              <tbody>
                {data.pendingQc.items.slice(0, 8).map((j) => (
                  <tr key={j._id}>
                    <td>{j.animeTitle || j.animeId || '—'}</td>
                    <td>{j.episodeId?.split('-').pop()?.toUpperCase()}</td>
                    <td>{j.language}</td>
                    <td className="muted">{j.type}</td>
                    <td className="muted">{j.vendorName || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div className="card" style={{ marginTop: 18 }}>
        <h2>All localization jobs</h2>
        <div className="filters" style={{ marginTop: 4 }}>
          <select value={f.state} onChange={(e) => set('state', e.target.value)}>
            <option value="">All states</option>
            {STATES.map((s) => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
          </select>
          <select value={f.language} onChange={(e) => set('language', e.target.value)}>
            <option value="">All languages</option>
            {LANGS.map((l) => <option key={l}>{l}</option>)}
          </select>
          <select value={f.type} onChange={(e) => set('type', e.target.value)}>
            <option value="">Subs + dubs</option>
            {TYPES.map((t) => <option key={t}>{t}</option>)}
          </select>
        </div>
        {(data?.jobs?.items || []).length === 0 ? <Empty>No jobs match the filters.</Empty> : (
          <table className="tbl">
            <thead><tr><th>Anime</th><th>Episode</th><th>Language</th><th>Territory</th><th>Type</th><th>Vendor</th><th>State</th></tr></thead>
            <tbody>
              {data.jobs.items.map((j) => (
                <tr key={j._id}>
                  <td>{j.animeTitle || j.animeId || '—'}</td>
                  <td>{j.episodeId?.split('-').pop()?.toUpperCase()}</td>
                  <td>{j.language}</td>
                  <td>{j.territory}</td>
                  <td className="muted">{j.type}</td>
                  <td className="muted">{j.vendorName || '—'}</td>
                  <td><Pill v={j.state} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {totalPages > 1 && (
          <div className="pager">
            <button className="ghost" disabled={f.page <= 1} onClick={() => set('page', f.page - 1)}>← Prev</button>
            <span>Page {f.page} / {totalPages}</span>
            <button className="ghost" disabled={f.page >= totalPages} onClick={() => set('page', f.page + 1)}>Next →</button>
          </div>
        )}
      </div>
    </>
  );
}
