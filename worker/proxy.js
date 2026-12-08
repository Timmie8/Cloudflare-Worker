const ORIGIN = '*'; // vervang door 'https://<jouw-user>.github.io' in productie
const TTL = { 1: 45, 5: 120, 15: 300, 60: 900 };

const cors = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Headers': 'content-type',
};

export default {
  async fetch(req, env, ctx) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    const u = new URL(req.url);
    if (u.pathname !== '/bars') return new Response('not found', { status: 404 });

    const sym = (u.searchParams.get('symbol') || 'AAPL').toUpperCase();
    const tf  = parseInt(u.searchParams.get('tf') || '5', 10);
    const n   = Math.min(parseInt(u.searchParams.get('n') || '2000', 10), 20000);

    const cacheKey = new Request(u.toString(), req);
    const cache = caches.default;
    let hit = await cache.match(cacheKey);
    if (hit) return withCors(hit);

    let bars = null, src = 'polygon';
    try { bars = await polygon(sym, tf, n, env.POLYGON_KEY); } catch (e) {}
    if (!bars?.length) { src = 'twelvedata';
      try { bars = await twelve(sym, tf, n, env.TD_KEY); } catch (e) {} }
    if (!bars?.length) { src = 'yahoo';
      try { bars = await yahoo(sym, tf, n); } catch (e) {} }
    if (!bars?.length) return json({ error: 'all providers failed' }, 502);

    const res = json({ symbol: sym, tf, source: src, bars });
    res.headers.set('Cache-Control', `public, max-age=${TTL[tf] ?? 120}`);
    ctx.waitUntil(cache.put(cacheKey, res.clone()));
    return withCors(res);
  }
};

const json = (o, s = 200) => new Response(JSON.stringify(o),
  { status: s, headers: { 'content-type': 'application/json', ...cors } });
const withCors = r => { const x = new Response(r.body, r);
  Object.entries(cors).forEach(([k, v]) => x.headers.set(k, v)); return x; };

async function polygon(sym, tf, n, key) {
  if (!key) throw new Error('no polygon key');
  const to = Date.now(), from = to - n * tf * 60000 * 1.8 - 864e5 * 5;
  const url = `https://api.polygon.io/v2/aggs/ticker/${sym}/range/${tf}/minute/`
    + `${from}/${to}?adjusted=true&sort=asc&limit=50000&apiKey=${key}`;
  const j = await (await fetch(url)).json();
  return (j.results || []).map(b => ({
    t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v
  }));
}

async function twelve(sym, tf, n, key) {
  if (!key) throw new Error('no td key');
  const url = `https://api.twelvedata.com/time_series?symbol=${sym}`
    + `&interval=${tf}min&outputsize=${Math.min(n, 5000)}`
    + `&format=JSON&timezone=UTC&apikey=${key}`;
  const j = await (await fetch(url)).json();
  if (!j.values) throw new Error(j.message || 'td error');
  return j.values.map(b => ({
    t: Date.parse(b.datetime.replace(' ', 'T') + 'Z'),
    o: +b.open, h: +b.high, l: +b.low, c: +b.close, v: +b.volume
  })).reverse();
}

async function yahoo(sym, tf, n) {
  const range = tf <= 1 ? '5d' : '1mo';
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${sym}`
    + `?interval=${tf}m&range=${range}`;
  const j = await (await fetch(url, {
    headers: { 'user-agent': 'Mozilla/5.0' }
  })).json();
  const r = j.chart?.result?.[0]; if (!r) throw new Error('yahoo');
  const q = r.indicators.quote[0];
  return r.timestamp.map((t, i) => ({
    t: t * 1000, o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i], v: q.volume[i] || 0
  })).filter(b => b.o != null);
}
