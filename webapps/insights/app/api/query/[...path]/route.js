// Server-side proxy to the Query API. The insights portal is a pure read-side
// consumer: this is its ONLY upstream — no command or admin services are reachable.
const QUERY_URL = process.env.QUERY_URL || 'http://localhost:3002';

export async function GET(req, { params }) {
  const path = (params.path || []).join('/');
  const target = `${QUERY_URL}/api/${path}${req.nextUrl.search}`;
  try {
    const upstream = await fetch(target, { cache: 'no-store' });
    const text = await upstream.text();
    return new Response(text, { status: upstream.status, headers: { 'Content-Type': 'application/json' } });
  } catch (err) {
    return Response.json({ error: 'query service unreachable', detail: String(err.message) }, { status: 502 });
  }
}
