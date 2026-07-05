'use client';

import { useEffect, useRef, useState } from 'react';

// Poll one or more read-model queries on an interval (read side is eventually
// consistent — the portal simply re-reads; there is no write path here).
export function usePoll(loader, intervalMs = 8000, deps = []) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const timer = useRef(null);
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const next = await loader();
        if (alive) { setData(next); setError(null); }
      } catch (err) {
        if (alive) setError(err.message);
      }
    };
    tick();
    timer.current = setInterval(tick, intervalMs);
    return () => { alive = false; clearInterval(timer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, error };
}

export function Pill({ v }) {
  if (!v) return null;
  return <span className={`pill ${v}`}>{String(v).replace(/_/g, ' ')}</span>;
}

export function Kpi({ n, l, tone = '' }) {
  return (
    <div className={`kpi ${tone}`}>
      <div className="n">{n == null ? '—' : n}</div>
      <div className="l">{l}</div>
    </div>
  );
}

export function Poster({ src, title, className = 'poster' }) {
  const [broken, setBroken] = useState(false);
  if (!src || broken) return <div className={`poster-fallback ${className === 'poster' ? '' : className}`}>{title}</div>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img className={className} src={src} alt={title} loading="lazy" onError={() => setBroken(true)} />;
}

export function ErrBox({ error }) {
  if (!error) return null;
  return <div className="errbox">Read model unavailable: {error}</div>;
}

export function Empty({ children }) {
  return <div className="empty">{children}</div>;
}
