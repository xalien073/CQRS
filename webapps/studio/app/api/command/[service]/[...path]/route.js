// Server-side proxy to the write-side command services. The browser only ever talks
// to the web origin; this handler forwards over the internal docker network.
const TARGETS = {
  catalog: process.env.CATALOG_URL || 'http://localhost:3011',
  production: process.env.PRODUCTION_URL || 'http://localhost:3001',
  localization: process.env.LOCALIZATION_URL || 'http://localhost:3012',
  rights: process.env.RIGHTS_URL || 'http://localhost:3013',
  release: process.env.RELEASE_URL || 'http://localhost:3014',
};

async function forward(req, params) {
  const base = TARGETS[params.service];
  if (!base) return Response.json({ error: `Unknown command service: ${params.service}` }, { status: 404 });
  const path = (params.path || []).join('/');
  const target = `${base}/api/${path}${req.nextUrl.search}`;
  const headers = { 'Content-Type': 'application/json' };
  for (const h of ['idempotency-key', 'x-correlation-id']) {
    const v = req.headers.get(h);
    if (v) headers[h] = v;
  }
  const body = req.method === 'GET' ? undefined : await req.text();

  try {
    const upstream = await fetch(target, { method: req.method, headers, body });
    const text = await upstream.text();
    return new Response(text, { status: upstream.status, headers: { 'Content-Type': 'application/json' } });
  } catch (err) {
    return Response.json({ error: `${params.service} command service unreachable`, detail: String(err.message) }, { status: 502 });
  }
}

export async function POST(req, { params }) { return forward(req, params); }
export async function GET(req, { params }) { return forward(req, params); }
