'use client';

import { useCallback, useEffect, useState } from 'react';
import { cmd, q } from '../../lib/api';
import { Toast, Pill, Consistency, useCommandRunner } from '../../components/ui';

const STAGES = [
  'PLANNED', 'SCRIPTING', 'STORYBOARDING', 'KEY_ANIMATION', 'IN_BETWEEN_ANIMATION',
  'COLORING', 'COMPOSITING', 'VOICE_RECORDING', 'EDITING', 'QUALITY_CONTROL',
  'DELIVERY_READY', 'COMPLETED',
];
const nextStage = (s) => STAGES[STAGES.indexOf(s) + 1] || null;

const STUDIOS = [
  { id: 'mappa', name: 'MAPPA' }, { id: 'ufotable', name: 'ufotable' }, { id: 'wit', name: 'WIT Studio' },
  { id: 'bones', name: 'Bones' }, { id: 'madhouse', name: 'Madhouse' }, { id: 'toei', name: 'Toei Animation' },
  { id: 'cloverworks', name: 'CloverWorks' }, { id: 'a1', name: 'A-1 Pictures' }, { id: 'whitefox', name: 'White Fox' },
];

export default function ProductionBoard() {
  const { toast, busy, ec, run } = useCommandRunner();
  const [items, setItems] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [timeline, setTimeline] = useState(null);
  const [animeList, setAnimeList] = useState([]);
  const [startForm, setStartForm] = useState({ animeId: '', seasonNumber: 1, episodeNumber: 1 });
  const [blocker, setBlocker] = useState('Awaiting studio assets');
  const [rejectReason, setRejectReason] = useState('Quality below bar');
  const [studio, setStudio] = useState('mappa');

  const refresh = useCallback(async () => {
    const [list, anime] = await Promise.all([q('productions?pageSize=100'), q('anime?pageSize=60')]);
    if (list) setItems(list.items || []);
    if (anime) setAnimeList(anime.items || []);
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 3000);
    return () => clearInterval(t);
  }, [refresh]);

  const selected = items.find((p) => p._id === selectedId) || null;

  useEffect(() => {
    if (!selectedId) return setTimeline(null);
    q(`productions/${selectedId}/timeline`).then((t) => setTimeline(t && t.entries ? t : null));
  }, [selectedId, items]);

  const track = { trackWith: (d) => `productions/${d.aggregateId}` };
  const act = (path, body, msg) => run(() => cmd('production', `productions/${selected._id}/${path}`, body || {}), msg, track).then(refresh);

  const startProduction = async () => {
    const anime = animeList.find((a) => a._id === startForm.animeId);
    if (!anime) return;
    const epId = `${anime._id}-s${String(startForm.seasonNumber).padStart(2, '0')}e${String(startForm.episodeNumber).padStart(2, '0')}`;
    await run(() => cmd('production', 'productions/start', {
      animeId: anime._id, episodeId: epId, animeTitle: anime.titleEnglish,
      season: Number(startForm.seasonNumber), episode: Number(startForm.episodeNumber),
    }), `Production started for ${anime.titleEnglish}`, track);
    refresh();
  };

  const advance = () => {
    if (!selected) return;
    if (selected.stageState === 'IN_PROGRESS') {
      act(`stages/${selected.currentStage}/complete`, {}, `Completed ${selected.currentStage}`);
    } else {
      const ns = nextStage(selected.currentStage);
      if (ns) act(`stages/${ns}/start`, {}, `Started ${ns}`);
    }
  };

  const advanceLabel = !selected ? '' : selected.stageState === 'IN_PROGRESS'
    ? `✓ Complete ${selected.currentStage}` : `▶ Start ${nextStage(selected.currentStage) || '—'}`;

  const byStage = Object.fromEntries(STAGES.map((s) => [s, []]));
  for (const p of items) (byStage[p.currentStage] || byStage.PLANNED).push(p);

  return (
    <>
      <div className="pagehead">
        <h1>Production Board</h1>
        <div className="sub">11-stage pipeline · no skips, rejections gate progress, blockers gate delivery</div>
      </div>

      <div className="grid cols2" style={{ marginBottom: 18 }}>
        <div className="card">
          <h2>Start episode production</h2>
          <div className="row">
            <div>
              <label>Anime (from catalog)</label>
              <select value={startForm.animeId} onChange={(e) => setStartForm({ ...startForm, animeId: e.target.value })}>
                <option value="">— pick a title —</option>
                {animeList.map((a) => <option key={a._id} value={a._id}>{a.titleEnglish}</option>)}
              </select>
            </div>
            <div><label>Season</label><input type="number" value={startForm.seasonNumber} onChange={(e) => setStartForm({ ...startForm, seasonNumber: e.target.value })} /></div>
            <div><label>Episode</label><input type="number" value={startForm.episodeNumber} onChange={(e) => setStartForm({ ...startForm, episodeNumber: e.target.value })} /></div>
          </div>
          <button onClick={startProduction} disabled={busy || !startForm.animeId}>▶ Start production (202)</button>
        </div>
        <Consistency ec={ec} />
      </div>

      {selected && (
        <div className="card" style={{ marginBottom: 18 }}>
          <h2>Selected · {selected.animeTitle} S{selected.season}E{selected.episode}
            &nbsp;<Pill v={selected.status} /> <span className="muted">read v{selected.projectionVersion} · {selected.studioName || 'no studio'}</span></h2>
          <div className="btnrow">
            <button className="sm" onClick={advance} disabled={busy || selected.status !== 'ACTIVE' || selected.stageState === 'REJECTED'}>{advanceLabel}</button>
            {selected.stageState === 'IN_PROGRESS' && (
              <button className="ghost sm" onClick={() => act(`stages/${selected.currentStage}/reject`, { reason: rejectReason }, 'Stage rejected')} disabled={busy}>✕ Reject stage</button>
            )}
            {selected.stageState === 'REJECTED' && (
              <button className="sm" onClick={() => act(`stages/${selected.currentStage}/reopen`, {}, 'Stage reopened')} disabled={busy}>↻ Reopen {selected.currentStage}</button>
            )}
            {selected.status === 'ACTIVE' && (
              <button className="ghost sm" onClick={() => act('blockers', { reason: blocker }, 'Blocker reported')} disabled={busy}>⚠ Report blocker</button>
            )}
            {selected.status === 'BLOCKED' && (
              <button className="sm" onClick={() => act('blockers/resolve', {}, 'Blocker resolved')} disabled={busy}>✓ Resolve blocker</button>
            )}
            {selected.currentStage === 'QUALITY_CONTROL' && selected.stageState === 'COMPLETED' && selected.status === 'ACTIVE' && (
              <button className="sm" onClick={() => act('delivery-ready', {}, 'Marked delivery-ready')} disabled={busy}>📦 Mark delivery-ready</button>
            )}
          </div>
          <div className="row" style={{ marginTop: 4 }}>
            <div><label>Blocker reason</label><input value={blocker} onChange={(e) => setBlocker(e.target.value)} /></div>
            <div><label>Rejection reason</label><input value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} /></div>
            <div>
              <label>Assign studio</label>
              <div className="row">
                <select value={studio} onChange={(e) => setStudio(e.target.value)}>
                  {STUDIOS.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                <button className="sm" style={{ marginTop: 0, flex: '0 0 auto' }} disabled={busy}
                  onClick={() => act('studio', STUDIOS.find((s) => s.id === studio), 'Studio assigned')}>Assign</button>
              </div>
            </div>
          </div>
          {timeline && (
            <>
              <h2 style={{ marginTop: 16 }}>Stage timeline</h2>
              <div className="timeline" style={{ maxHeight: 200, overflowY: 'auto' }}>
                {[...timeline.entries].reverse().map((e) => (
                  <div className="tl-item" key={e.version}>
                    <strong>v{e.version}</strong> · {e.eventType} — <code className="k">{e.stage}</code> {e.blockerReason ? `· ${e.blockerReason}` : ''}
                    <div className="when">{new Date(e.at).toLocaleString()}</div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      <div className="kanban">
        {STAGES.map((st) => (
          <div className="kcol" key={st}>
            <h3>{st.replaceAll('_', ' ')} <span>{byStage[st].length}</span></h3>
            {byStage[st].map((p) => (
              <div key={p._id} className={`kcard ${p._id === selectedId ? 'sel' : ''}`} onClick={() => setSelectedId(p._id)}>
                <div className="t">{p.animeTitle}</div>
                <div className="s"><span>S{p.season}E{p.episode} · {p.studioName || '—'}</span><Pill v={p.status} /></div>
                {p.stageState === 'REJECTED' && <div className="s" style={{ color: 'var(--danger)' }}>✕ stage rejected</div>}
                <div className="bar"><span style={{ width: `${p.progressPercent}%` }} /></div>
              </div>
            ))}
          </div>
        ))}
      </div>

      <Toast toast={toast} />
    </>
  );
}
