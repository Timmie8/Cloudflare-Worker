const ORIGIN = '*';
const TTL = { 1: 45, 5: 120, 15: 300, 60: 900 };

const cors = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Headers': 'content-type',
};

export default {
  async fetch(req, env, ctx) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    const u = new URL(req.url);
    const path = u.pathname;

    if (path === '/bars') return handleBars(u, env, ctx);
    if (path === '/yahoo') return handleYahoo(u, env, ctx);
    if (path === '/finnhub') return handleFinnhub(u, env, ctx);

    return new Response('not found', { status: 404 });
  }
};

async function handleBars(u, env, ctx) {
  const sym = (u.searchParams.get('symbol') || 'AAPL').toUpperCase();
  const tf = parseInt(u.searchParams.get('tf') || '5', 10);
  const n = Math.min(parseInt(u.searchParams.get('n') || '2000', 10), 20000);

  const cacheKey = new Request(u.toString(), new Request(u.toString()));
  const cache = caches.default;
  let hit = await cache.match(cacheKey);
  if (hit) return withCors(hit);

  let bars = null, src = 'polygon';

  // Polygon (als key aanwezig)
  if (env.POLYGON_KEY) {
    try { bars = await polygon(sym, tf, n, env.POLYGON_KEY); src = 'polygon'; } catch (e) {}
  }

  // Yahoo fallback
  if (!bars?.length) {
    try {
      const range = tf <= 5 ? '5d' : '1mo';
      bars = await yahoo(sym, tf, range);
      src = 'yahoo';
    } catch (e) {}
  }

  // Finnhub fallback
  if (!bars?.length && env.FINNHUB_KEY) {
    try { bars = await finnhub(sym, tf, n, env.FINNHUB_KEY); src = 'finnhub'; } catch (e) {}
  }

  if (!bars?.length) return json({ error: 'all providers failed' }, 502);

  const res = json({ symbol: sym, tf, source: src, bars });
  res.headers.set('Cache-Control', `public, max-age=${TTL[tf] ?? 120}`);
  ctx.waitUntil(cache.put(cacheKey, res.clone()));
  return withCors(res);
}

async function handleYahoo(u, env, ctx) {
  const sym = u.searchParams.get('symbol') || 'AAPL';
  const tf = u.searchParams.get('tf') || '5';
  const range = u.searchParams.get('range') || '5d';

  const cacheKey = new Request(u.toString(), new Request(u.toString()));
  const cache = caches.default;
  let hit = await cache.match(cacheKey);
  if (hit) return withCors(hit);

  try {
    const j = await yahoo(sym, tf, range);
    const res = json(j);
    res.headers.set('Cache-Control', `public, max-age=${TTL[tf] ?? 120}`);
    ctx.waitUntil(cache.put(cacheKey, res.clone()));
    return withCors(res);
  } catch (e) {
    return json({ error: e.message }, 502);
  }
}

async function handleFinnhub(u, env, ctx) {
  if (!env.FINNHUB_KEY) return json({ error: 'no finnhub key' }, 400);

  const sym = u.searchParams.get('symbol') || 'AAPL';
  const tf = parseInt(u.searchParams.get('tf') || '5', 10);
  const n = Math.min(parseInt(u.searchParams.get('n') || '2000', 10), 20000);

  const cacheKey = new Request(u.toString(), new Request(u.toString()));
  const cache = caches.default;
  let hit = await cache.match(cacheKey);
  if (hit) return withCors(hit);

  try {
    const bars = await finnhub(sym, tf, n, env.FINNHUB_KEY);
    const res = json({ symbol: sym, tf, source: 'finnhub', bars });
    res.headers.set('Cache-Control', `public, max-age=${TTL[tf] ?? 120}`);
    ctx.waitUntil(cache.put(cacheKey, res.clone()));
    return withCors(res);
  } catch (e) {
    return json({ error: e.message }, 502);
  }
}

// --- Data fetchers ---
async function polygon(sym, tf, n, key) {
  const to = Date.now(), from = to - n * tf * 60000 * 1.8 - 864e5 * 5;
  const url = `https://api.polygon.io/v2/aggs/ticker/${sym}/range/${tf}/minute/`
    + `${from}/${to}?adjusted=true&sort=asc&limit=50000&apiKey=${key}`;
  const j = await (await fetch(url)).json();
  return (j.results || []).map(b => ({
    t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v
  }));
}

async function yahoo(sym, tf, range) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${sym}`
    + `?interval=${tf}m&range=${range}`;
  const j = await (await fetch(url, {
    headers: { 'user-agent': 'Mozilla/5.0' }
  })).json();
  const r = j.chart?.result?.[0];
  if (!r) throw new Error('yahoo: no result');
  const q = r.indicators.quote[0];
  return {
    chart: {
      result: [{
        timestamp: r.timestamp,
        indicators: { quote: [q] }
      }]
    }
  };
}

async function finnhub(sym, tf, n, key) {
  const resolution = tf <= 1 ? '1' : tf <= 5 ? '5' : tf <= 15 ? '15' : '60';
  const to = Math.floor(Date.now() / 1000);
  const from = to - n * tf * 60;
  const url = `https://finnhub.io/api/v1/stock/candle`
    + `?symbol=${sym}&resolution=${resolution}&from=${from}&to=${to}`
    + `&token=${key}`;
  const j = await (await fetch(url)).json();
  if (j.s !== 'ok') throw new Error(`finnhub: ${j.s || 'error'}`);
  return j.t.map((t, i) => ({
    t: t * 1000, o: j.o[i], h: j.h[i], l: j.l[i], c: j.c[i], v: j.v[i]
  }));
}

// --- Helpers ---
const json = (o, s = 200) => new Response(JSON.stringify(o),
  { status: s, headers: { 'content-type': 'application/json', ...cors } });
const withCors = r => { const x = new Response(r.body, r);
  Object.entries(cors).forEach(([k, v]) => x.headers.set(k, v)); return x; };
