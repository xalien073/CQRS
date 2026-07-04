'use client';

import { useEffect, useState, useCallback, useRef } from 'react';

const STAGES = [
  'PLANNED', 'SCRIPTING', 'STORYBOARDING', 'KEY_ANIMATION', 'IN_BETWEEN_ANIMATION',
  'COLORING', 'COMPOSITING', 'VOICE_RECORDING', 'EDITING', 'QUALITY_CONTROL',
  'DELIVERY_READY', 'COMPLETED',
];
const nextStage = (s) => STAGES[STAGES.indexOf(s) + 1] || null;
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2));

async function cmd(path, body) {
  const res = await fetch(`/api/command/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': uuid(), 'X-Correlation-Id': uuid() },
    body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}
const q = (path) => fetch(`/api/query/${path}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null));

export default function Page() {
  const [productions, setProductions] = useState([]);
  const [summary, setSummary] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [form, setForm] = useState({ animeTitle: 'Celestial Ronin', season: 1, episode: 1 });
  const [blocker, setBlocker] = useState('Awaiting studio assets');
  const [toast, setToast] = useState(null);
  const [busy, setBusy] = useState(false);
  const [ec, setEc] = useState(null); // { productionId, sqlite, mongo, converged, ms }
  const ecTimer = useRef(null);

  const refresh = useCallback(async () => {
    const [list, sum] = await Promise.all([q('productions?pageSize=50'), q('dashboards/production-summary')]);
    if (list) setProductions(list.items || []);
    if (sum) setSummary(sum);
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 3000);
    return () => clearInterval(t);
  }, [refresh]);

  const flash = (msg, err = false) => {
    setToast({ msg, err });
    setTimeout(() => setToast(null), 3500);
  };

  // Track eventual consistency: poll the read model until projectionVersion catches SQLite.
  const trackConvergence = useCallback((productionId, sqliteVersion) => {
    if (ecTimer.current) clearInterval(ecTimer.current);
    const started = Date.now();
    setEc({ productionId, sqlite: sqliteVersion, mongo: null, converged: false, ms: 0 });
    ecTimer.current = setInterval(async () => {
      const doc = await q(`productions/${productionId}`).catch(() => null);
      const mongo = doc && typeof doc.projectionVersion === 'number' ? doc.projectionVersion : null;
      const converged = mongo !== null && mongo >= sqliteVersion;
      const ms = Date.now() - started;
      setEc({ productionId, sqlite: sqliteVersion, mongo, converged, ms });
      if (converged || ms > 10000) {
        clearInterval(ecTimer.current);
        ecTimer.current = null;
        refresh();
      }
    }, 250);
  }, [refresh]);

  const run = async (fn, okMsg) => {
    setBusy(true);
    try {
      const data = await fn();
      if (data && data.aggregateId) {
        setSelectedId(data.aggregateId);
        trackConvergence(data.aggregateId, data.aggregateVersion);
      }
      flash(okMsg);
      refresh();
    } catch (e) {
      flash(e.message, true);
    } finally {
      setBusy(false);
    }
  };

  const start = () => run(
    () => cmd('productions/start', { animeTitle: form.animeTitle, season: Number(form.season), episode: Number(form.episode) }),
    'Production started (202 Accepted)'
  );

  const selected = productions.find((p) => p._id === selectedId) || null;

  const advance = () => {
    if (!selected) return;
    if (selected.stageState === 'IN_PROGRESS') {
      run(() => cmd(`productions/${selected._id}/stages/${selected.currentStage}/complete`, {}), `Completed ${selected.currentStage}`);
    } else {
      const ns = nextStage(selected.currentStage);
      if (!ns) return flash('Already at final stage', true);
      run(() => cmd(`productions/${selected._id}/stages/${ns}/start`, {}), `Started ${ns}`);
    }
  };

  const advanceLabel = selected
    ? selected.stageState === 'IN_PROGRESS'
      ? `Complete ${selected.currentStage}`
      : `Start ${nextStage(selected.currentStage) || '—'}`
    : 'Advance stage';

  const kpi = (n, l, cls) => (
    <div className={`kpi ${cls}`}><div className="n">{n}</div><div className="l">{l}</div></div>
  );
  const st = summary?.byStatus || {};

  return (
    <div className="shell">
      <div className="masthead">
        <div className="logo">◆</div>
        <div className="brand">NEBULYNX</div>
      </div>
      <div className="tagline">Anime Production Intelligence · CQRS write→event→read demo (SQLite → RabbitMQ → MongoDB)</div>

      <div className="kpis">
        {kpi(summary?.totalProductions ?? '—', 'Productions', '')}
        {kpi(st.ACTIVE ?? 0, 'Active', 'active')}
        {kpi(st.BLOCKED ?? 0, 'Blocked', 'blocked')}
        {kpi(st.COMPLETED ?? 0, 'Completed', 'completed')}
      </div>

      <div className="grid cols">
        {/* LEFT: command console + eventual consistency */}
        <div className="grid">
          <div className="card">
            <h2>Command console · write side</h2>
            <label>Anime title</label>
            <input value={form.animeTitle} onChange={(e) => setForm({ ...form, animeTitle: e.target.value })} />
            <div className="row">
              <div>
                <label>Season</label>
                <input type="number" value={form.season} onChange={(e) => setForm({ ...form, season: e.target.value })} />
              </div>
              <div>
                <label>Episode</label>
                <input type="number" value={form.episode} onChange={(e) => setForm({ ...form, episode: e.target.value })} />
              </div>
            </div>
            <button onClick={start} disabled={busy}>▶ Start episode production</button>

            <div style={{ marginTop: 22 }}>
              <h2>Selected production</h2>
              {selected ? (
                <>
                  <div className="muted" style={{ marginBottom: 8 }}>
                    <strong style={{ color: 'var(--text)' }}>{selected.animeTitle}</strong> · S{selected.season}E{selected.episode}
                    &nbsp;·&nbsp;<code className="k">{selected.currentStage}</code> ({selected.stageState})
                    &nbsp;·&nbsp;<span className={`pill ${selected.status}`}>{selected.status}</span>
                  </div>
                  <div className="btnrow">
                    <button onClick={advance} disabled={busy || selected.status !== 'ACTIVE'}>{advanceLabel}</button>
                    {selected.status === 'ACTIVE' && (
                      <button className="ghost" onClick={() => run(() => cmd(`productions/${selected._id}/blockers`, { reason: blocker }), 'Blocker reported')} disabled={busy}>⚠ Report blocker</button>
                    )}
                    {selected.status === 'BLOCKED' && (
                      <button className="ghost" onClick={() => run(() => cmd(`productions/${selected._id}/blockers/resolve`, {}), 'Blocker resolved')} disabled={busy}>✓ Resolve blocker</button>
                    )}
                  </div>
                  <label>Blocker reason</label>
                  <input value={blocker} onChange={(e) => setBlocker(e.target.value)} />
                </>
              ) : (
                <div className="muted">Select a production from the board, or start a new one.</div>
              )}
            </div>
          </div>

          <div className="card">
            <h2>Eventual consistency</h2>
            {ec ? (
              <>
                <div className="ec">
                  <div className="node">
                    <div className="k">SQLite (write)</div>
                    <div className="v" style={{ color: 'var(--violet-300)' }}>v{ec.sqlite}</div>
                  </div>
                  <div className={`arrow ${ec.converged ? '' : 'pulse'}`}>→</div>
                  <div className="node">
                    <div className="k">MongoDB (read)</div>
                    <div className="v" style={{ color: ec.converged ? 'var(--ok)' : 'var(--warn)' }}>{ec.mongo === null ? '—' : `v${ec.mongo}`}</div>
                  </div>
                </div>
                <div className={`ec-status ${ec.converged ? 'converged' : 'catching'}`}>
                  {ec.converged
                    ? `✓ Read model converged in ${ec.ms} ms`
                    : `catching up… projection lagging (${ec.ms} ms)`}
                </div>
              </>
            ) : (
              <div className="muted">Issue a command to watch the write model (SQLite) and read model (MongoDB) converge asynchronously via RabbitMQ.</div>
            )}
          </div>
        </div>

        {/* RIGHT: read-side board */}
        <div className="card">
          <h2>Productions board · read side</h2>
          <div className="board">
            {productions.length === 0 && <div className="empty">No productions yet.<br />Start one from the command console →</div>}
            {productions.map((p) => (
              <div key={p._id} className={`prod ${p._id === selectedId ? 'sel' : ''}`} onClick={() => setSelectedId(p._id)}>
                <div className="top">
                  <span className="title">{p.animeTitle}</span>
                  <span className={`pill ${p.status}`}>{p.status}</span>
                </div>
                <div className="se">Season {p.season} · Episode {p.episode} · read v{p.projectionVersion}</div>
                <div className="stage">{p.currentStage} · {p.stageState} · {p.progressPercent}%</div>
                <div className="bar"><span style={{ width: `${p.progressPercent}%` }} /></div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {toast && <div className={`toast ${toast.err ? 'err' : ''}`}>{toast.msg}</div>}
    </div>
  );
}
