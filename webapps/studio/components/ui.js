'use client';

import { useCallback, useRef, useState } from 'react';
import { q } from '../lib/api';

/** Toast + busy state + command runner with eventual-consistency tracking. */
export function useCommandRunner() {
  const [toast, setToast] = useState(null);
  const [busy, setBusy] = useState(false);
  const [ec, setEc] = useState(null); // { label, sqlite, mongo, converged, ms }
  const ecTimer = useRef(null);

  const flash = useCallback((msg, err = false) => {
    setToast({ msg, err });
    setTimeout(() => setToast(null), 3800);
  }, []);

  // Poll the read model until projectionVersion catches the returned aggregateVersion.
  const track = useCallback((queryPath, versionField, sqliteVersion, label) => {
    if (ecTimer.current) clearInterval(ecTimer.current);
    const started = Date.now();
    setEc({ label, sqlite: sqliteVersion, mongo: null, converged: false, ms: 0 });
    ecTimer.current = setInterval(async () => {
      const doc = await q(queryPath);
      const mongo = doc && typeof doc[versionField] === 'number' ? doc[versionField]
        : doc && doc.versions ? doc.versions.catalog : null;
      const converged = mongo !== null && mongo !== undefined && mongo >= sqliteVersion;
      const ms = Date.now() - started;
      setEc({ label, sqlite: sqliteVersion, mongo: mongo ?? null, converged, ms });
      if (converged || ms > 10000) {
        clearInterval(ecTimer.current);
        ecTimer.current = null;
      }
    }, 250);
  }, []);

  const run = useCallback(async (fn, okMsg, { trackWith } = {}) => {
    setBusy(true);
    try {
      const data = await fn();
      if (data && data.aggregateId && trackWith) {
        track(trackWith(data), 'projectionVersion', data.aggregateVersion, data.aggregateId);
      }
      flash(okMsg || `Accepted (202) · v${data.aggregateVersion}`);
      return data;
    } catch (e) {
      flash(e.message, true);
      return null;
    } finally {
      setBusy(false);
    }
  }, [flash, track]);

  return { toast, busy, ec, run, flash };
}

export function Toast({ toast }) {
  if (!toast) return null;
  return <div className={`toast ${toast.err ? 'err' : ''}`}>{toast.err ? '✕ ' : '✓ '}{toast.msg}</div>;
}

/** SQLite → MongoDB convergence visualizer (the CQRS split, made visible). */
export function Consistency({ ec }) {
  return (
    <div className="card">
      <h2>Eventual consistency</h2>
      {ec ? (
        <>
          <div className="ec">
            <div className="node">
              <div className="k">SQLite (write)</div>
              <div className="v" style={{ color: 'var(--violet-300)' }}>v{ec.sqlite}</div>
            </div>
            <div className={`arrow ${ec.converged ? '' : 'pulse'}`}>⇢ 🐇 ⇢</div>
            <div className="node">
              <div className="k">MongoDB (read)</div>
              <div className="v" style={{ color: ec.converged ? 'var(--ok)' : 'var(--warn)' }}>
                {ec.mongo === null ? '—' : `v${ec.mongo}`}
              </div>
            </div>
          </div>
          <div className={`ec-status ${ec.converged ? 'converged' : 'catching'}`}>
            {ec.converged
              ? `✓ Read model converged in ${ec.ms} ms`
              : `catching up via RabbitMQ… (${ec.ms} ms)`}
          </div>
        </>
      ) : (
        <div className="muted">Issue a command to watch the write model (SQLite) and read model (MongoDB) converge asynchronously via RabbitMQ.</div>
      )}
    </div>
  );
}

/** Poster with graceful CSS-gradient fallback when the real image can't load. */
export function Poster({ src, title, className = 'poster' }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return <div className="poster-fallback">{title}</div>;
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img className={className} src={src} alt={title} loading="lazy" onError={() => setFailed(true)} />;
}

export const Pill = ({ v }) => <span className={`pill ${v}`}>{v}</span>;
