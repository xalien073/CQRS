// Server-side proxy to the Production Command service. The browser only ever talks to the
// web origin; this handler forwards to the internal service over the docker network.
const COMMAND_URL = process.env.COMMAND_URL || 'http://localhost:3001';

async function forward(req, params) {
  const path = (params.path || []).join('/');
  const target = `${COMMAND_URL}/api/${path}${req.nextUrl.search}`;
  const headers = { 'Content-Type': 'application/json' };
  for (const h of ['idempotency-key', 'x-correlation-id']) {
    const v = req.headers.get(h);
    if (v) headers[h] = v;
  }
  const body = req.method === 'GET' ? undefined : await req.text();

  try {
    const upstream = await fetch(target, { method: req.method, headers, body });
    const text = await upstream.text();
    return new Response(text, {
      status: upstream.status,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return Response.json({ error: 'command service unreachable', detail: String(err.message) }, { status: 502 });
  }
}

export async function POST(req, { params }) {
  return forward(req, params);
}
export async function GET(req, { params }) {
  return forward(req, params);
}
