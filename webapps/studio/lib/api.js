'use client';

// Client-side helpers: every request goes to the web origin; server-side route
// handlers proxy to the internal services (write side / read side stay separated).

export const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2));

export async function cmd(service, path, body) {
  const res = await fetch(`/api/command/${service}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': uuid(), 'X-Correlation-Id': uuid() },
    body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 202) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export const q = (path) =>
  fetch(`/api/query/${path}`, { cache: 'no-store' }).then((r) => (r.ok || r.status === 202 ? r.json() : null)).catch(() => null);

export const admin = async (service, path, body) => {
  const res = await fetch(`/api/admin/${service}/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
};
