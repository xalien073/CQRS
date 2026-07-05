'use client';

// Production Intelligence — pipeline health: stage distribution, at-risk board,
// studio workload. Sources: production-summary, production_risk_dashboard,
// studio_workload_dashboard, episode_production_dashboard.

import { q, fmtDateTime } from '../../lib/api';
import { usePoll, Kpi, Pill, ErrBox, Empty } from '../../components/widgets';
import { C, HBars, Meter, Legend } from '../../components/charts';

const STAGE_ORDER = [
  'PLANNED', 'SCRIPTING', 'STORYBOARDING', 'KEY_ANIMATION', 'IN_BETWEEN_ANIMATION',
  'COLORING', 'COMPOSITING', 'VOICE_RECORDING', 'EDITING', 'QUALITY_CONTROL',
  'DELIVERY_READY', 'COMPLETED',
];

export default function ProductionPage() {
  const { data, error } = usePoll(async () => {
    const [summary, atRisk, studios, recent] = await Promise.all([
      q('dashboards/production-summary'),
      q('productions/at-risk'),
      q('studios'),
      q('productions?pageSize=15'),
    ]);
    return { summary, atRisk, studios, recent };
  }, 8000);

  const s = data?.summary;

  return (
    <>
      <div className="pagehead">
        <h1>Production Intelligence</h1>
        <span className="sub">Pipeline health across every episode in production</span>
      </div>
      <ErrBox error={error} />

      <div className="kpis">
        <Kpi n={s?.totalProductions} l="Total episodes" tone="violet" />
        <Kpi n={s?.byStatus?.ACTIVE || 0} l="Active" />
        <Kpi n={s?.byStatus?.BLOCKED || 0} l="Blocked" tone={s?.byStatus?.BLOCKED ? 'danger' : 'ok'} />
        <Kpi n={s?.byStatus?.COMPLETED || 0} l="Completed" tone="ok" />
        <Kpi n={data?.atRisk?.total} l="At risk" tone={data?.atRisk?.total ? 'warn' : 'ok'} />
      </div>

      <div className="grid cols2">
        <div className="card">
          <h2>Stage distribution</h2>
          <div className="cardsub">Episode count at each pipeline stage</div>
          <HBars
            color={C.violet}
            items={STAGE_ORDER.filter((st) => s?.byStage?.[st]).map((st) => ({
              label: st.replace(/_/g, ' '), value: s.byStage[st],
            }))}
          />
        </div>

        <div className="card">
          <h2>Studio workload</h2>
          <div className="cardsub">Episodes per studio with status split</div>
          {(data?.studios?.items || []).length === 0 ? <Empty>No studios assigned yet.</Empty> : (
            <>
              <table className="tbl">
                <thead><tr><th>Studio</th><th className="num">Episodes</th><th style={{ width: '38%' }}>Status split</th><th className="num">Avg progress</th></tr></thead>
                <tbody>
                  {data.studios.items.map((st) => {
                    const total = st.total || 1;
                    return (
                      <tr key={st._id}>
                        <td>{st.studioName}</td>
                        <td className="num">{st.total}</td>
                        <td>
                          <div className="stack" style={{ height: 12 }} title={`active ${st.active} · blocked ${st.blocked} · completed ${st.completed}`}>
                            {st.active > 0 && <div style={{ width: `${(st.active / total) * 100}%`, background: C.violet }} />}
                            {st.blocked > 0 && <div style={{ width: `${(st.blocked / total) * 100}%`, background: C.rose }} />}
                            {st.completed > 0 && <div style={{ width: `${(st.completed / total) * 100}%`, background: C.green }} />}
                          </div>
                        </td>
                        <td className="num">{st.avgProgress}%</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <Legend items={[
                { label: 'Active', color: C.violet },
                { label: 'Blocked', color: C.rose },
                { label: 'Completed', color: C.green },
              ]} />
            </>
          )}
        </div>
      </div>

      <div className="card" style={{ marginTop: 18 }}>
        <h2>At-risk productions</h2>
        <div className="cardsub">Blocked episodes or rejected stage gates</div>
        {(data?.atRisk?.items || []).length === 0 ? <Empty>Nothing at risk. Smooth sailing.</Empty> : (
          <table className="tbl">
            <thead><tr><th>Anime</th><th>Episode</th><th>Studio</th><th>Stage</th><th>Status</th><th>Reason</th><th>Blocked since</th></tr></thead>
            <tbody>
              {data.atRisk.items.map((p) => (
                <tr key={p._id}>
                  <td>{p.animeTitle}</td>
                  <td>S{p.season}E{p.episode}</td>
                  <td className="muted">{p.studioName || '—'}</td>
                  <td><Pill v={p.currentStage} /></td>
                  <td><Pill v={p.stageState === 'REJECTED' ? 'REJECTED' : p.status} /></td>
                  <td className="muted">{p.blockerReason || '—'}</td>
                  <td className="muted">{p.blockedSinceUtc ? fmtDateTime(p.blockedSinceUtc) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card" style={{ marginTop: 18 }}>
        <h2>Recently updated episodes</h2>
        {(data?.recent?.items || []).length === 0 ? <Empty>No production activity yet.</Empty> : (
          <table className="tbl">
            <thead><tr><th>Anime</th><th>Episode</th><th>Stage</th><th style={{ width: '26%' }}>Progress</th><th>Status</th></tr></thead>
            <tbody>
              {data.recent.items.map((p) => (
                <tr key={p._id}>
                  <td>{p.animeTitle}</td>
                  <td>S{p.season}E{p.episode}</td>
                  <td><Pill v={p.currentStage} /></td>
                  <td>
                    <Meter pct={p.progressPercent} color={p.atRisk ? C.rose : C.violet} />
                  </td>
                  <td><Pill v={p.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
