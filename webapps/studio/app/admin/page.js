'use client';

import { useCallback, useEffect, useState } from 'react';
import { admin } from '../../lib/api';
import { Toast, useCommandRunner } from '../../components/ui';

export default function AdminPage() {
  const { toast, busy, run, flash } = useCommandRunner();
  const [status, setStatus] = useState(null);
  const [archive, setArchive] = useState(null);

  const refresh = useCallback(async () => {
    try {
      const [s, a] = await Promise.all([
        admin('projections', 'projections/status'),
        admin('archive', 'stats'),
      ]);
      setStatus(s);
      setArchive(a);
    } catch { /* services may still be starting */ }
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 4000);
    return () => clearInterval(t);
  }, [refresh]);

  const rebuild = async (collection) => {
    await run(async () => {
      const r = await admin('projections', `projections/${collection}/rebuild`, {});
      flash(`Rebuilding ${collection}: replayed ${r.replay?.published ?? '?'} archived events`);
      return null;
    });
    setTimeout(refresh, 1500);
  };

  const rebuildable = status
    ? Object.keys(status.documentCounts || {}).filter((c) => !['projection_checkpoints', 'projection_failures'].includes(c))
    : [];

  return (
    <>
      <div className="pagehead">
        <h1>Admin · Projections & Archive</h1>
        <div className="sub">Rebuild read models from the immutable event journal — consumers dedupe, replay is safe</div>
      </div>

      <div className="grid cols2">
        <div className="card">
          <h2>Read-model collections</h2>
          {!status ? <div className="empty">Loading…</div> : (
            <table className="tbl">
              <thead><tr><th>Collection</th><th>Docs</th><th></th></tr></thead>
              <tbody>
                {rebuildable.map((c) => (
                  <tr key={c}>
                    <td><code className="k">{c}</code></td>
                    <td>{status.documentCounts[c]}</td>
                    <td><button className="ghost sm" disabled={busy} onClick={() => rebuild(c)}>↻ Rebuild from archive</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="grid">
          <div className="card">
            <h2>Event archive</h2>
            {!archive ? <div className="empty">Loading…</div> : (
              <>
                <div className="kpis" style={{ marginBottom: 8 }}>
                  <div className="kpi violet"><div className="n">{archive.totalEvents}</div><div className="l">Archived events</div></div>
                </div>
                <div style={{ maxHeight: 260, overflowY: 'auto' }}>
                  <table className="tbl">
                    <thead><tr><th>Event type</th><th>Count</th></tr></thead>
                    <tbody>
                      {(archive.byType || []).map((r) => (
                        <tr key={r.message_type}><td className="muted">{r.message_type}</td><td>{r.c}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>

          <div className="card">
            <h2>Consumer checkpoints & failures</h2>
            {!status ? <div className="empty">Loading…</div> : (
              <>
                <table className="tbl">
                  <thead><tr><th>Consumer</th><th>Last aggregate</th><th>v</th><th>At</th></tr></thead>
                  <tbody>
                    {(status.checkpoints || []).map((c) => (
                      <tr key={c._id}>
                        <td><code className="k">{c._id}</code></td>
                        <td className="muted">{c.lastAggregateId}</td>
                        <td>{c.lastVersion}</td>
                        <td className="muted">{c.at?.slice(11, 19)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="muted" style={{ marginTop: 10 }}>
                  Failures/gaps: {(status.failures || []).map((f) => `${f._id}: ${f.count}`).join(' · ') || 'none'}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      <Toast toast={toast} />
    </>
  );
}
