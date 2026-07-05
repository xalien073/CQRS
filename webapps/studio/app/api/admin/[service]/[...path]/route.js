// Server-side proxy for admin tooling (projection rebuilds, archive stats/replay).
const TARGETS = {
  projections: process.env.PROJECTION_URL || 'http://localhost:3003',
  archive: process.env.ARCHIVE_URL || 'http://localhost:3015',
};

async function forward(req, params) {
  const base = TARGETS[params.service];
  if (!base) return Response.json({ error: `Unknown admin service: ${params.service}` }, { status: 404 });
  const path = (params.path || []).join('/');
  const target = `${base}/admin/${path}${req.nextUrl.search}`;
  const body = req.method === 'GET' ? undefined : await req.text();
  try {
    const upstream = await fetch(target, {
      method: req.method, headers: { 'Content-Type': 'application/json' }, body, cache: 'no-store',
    });
    const text = await upstream.text();
    return new Response(text, { status: upstream.status, headers: { 'Content-Type': 'application/json' } });
  } catch (err) {
    return Response.json({ error: `${params.service} admin unreachable`, detail: String(err.message) }, { status: 502 });
  }
}

export async function POST(req, { params }) { return forward(req, params); }
export async function GET(req, { params }) { return forward(req, params); }
