import { CFG, isDemo, isCrypto, isStock } from './config.js';

const mem = new Map();

// --- US/Eastern helpers (DST-veilig) ---
const etFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', hour12: false,
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit'
});
export function etParts(t) {
  const p = Object.fromEntries(
    etFmt.formatToParts(t).map(x => [x.type, x.value]));
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    min: (+p.hour % 24) * 60 + +p.minute
  };
}
export function sessionStart(t) {
  const { date } = etParts(t);
  const guess = Date.parse(date + 'T13:30:00Z');
  const g = etParts(guess).min;
  return guess + (570 - g) * 60000;
}

// --- Feed met fallback chain ---
export async function getBars(symbol, tf = CFG.baseTf, n = 3000) {
  const key = `${symbol}:${tf}`;
  const c = mem.get(key);
  if (c && Date.now() - c.at < (isDemo() ? CFG.demoPollMs : CFG.pollMs))
    return { bars: c.bars, source: c.source, stale: false };

  let bars, source;

  // Probeer in volgorde: Binance → Yahoo → Finnhub
  const attempts = [];

  if (isCrypto(symbol)) {
    attempts.push(() => binance(symbol, tf, n));
  }

  if (isStock(symbol) || isCrypto(symbol)) {
    attempts.push(() => yahoo(symbol, tf, n));
    if (CFG.finnhubKey) attempts.push(() => finnhub(symbol, tf, n));
  }

  for (const attempt of attempts) {
    try {
      bars = await attempt();
      if (bars?.length) {
        source = attempt.name || 'unknown';
        break;
      }
    } catch (e) {
      console.warn(`Data source failed:`, e.message);
    }
  }

  if (!bars?.length) {
    if (c) return { bars: c.bars, source: c.source, stale: true };
    throw new Error(`Geen data voor ${symbol}. Probeer een ander symbool.`);
  }

  mem.set(key, { at: Date.now(), bars, source, stale: false });
  return { bars, source, stale: false };
}

// --- Binance (crypto, geen key) ---
async function binance(symbol, tf, n) {
  const url = `https://api.binance.com/api/v3/klines`
    + `?symbol=${symbol}&interval=${tf}m&limit=${Math.min(n, 1000)}`;
  const j = await (await fetch(url)).json();
  if (!Array.isArray(j)) throw new Error('Binance: ongeldig symbool');
  return j.map(k => ({
    t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5]
  }));
}

// --- Yahoo Finance (gratis, geen key, via worker of direct) ---
async function yahoo(symbol, tf, n) {
  const range = tf <= 1 ? '5d' : tf <= 5 ? '5d' : '1mo';
  let url;

  if (isDemo() && !CFG.worker) {
    // Directe Yahoo call (kan CORS issues geven)
    url = `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}`
      + `?interval=${tf}m&range=${range}`;
    const j = await (await fetch(url, {
      headers: { 'user-agent': 'Mozilla/5.0' }
    })).json();
    return parseYahoo(j);
  } else {
    // Via worker (voorkomt CORS)
    url = `${CFG.worker}/yahoo?symbol=${symbol}&tf=${tf}&range=${range}`;
    const j = await (await fetch(url)).json();
    return parseYahoo(j);
  }
}

function parseYahoo(j) {
  const r = j.chart?.result?.[0];
  if (!r) throw new Error('Yahoo: geen data');
  const q = r.indicators.quote[0];
  if (!q?.open?.length) throw new Error('Yahoo: lege data');
  return r.timestamp.map((t, i) => ({
    t: t * 1000,
    o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i],
    v: q.volume[i] || 0
  })).filter(b => b.o != null && b.h != null);
}

// --- Finnhub (vereist key, gratis tier) ---
async function finnhub(symbol, tf, n) {
  if (!CFG.finnhubKey) throw new Error('Finnhub: geen key');

  const resolution = tf <= 1 ? '1' : tf <= 5 ? '5' : tf <= 15 ? '15' : '60';
  const to = Math.floor(Date.now() / 1000);
  const from = to - n * tf * 60;

  let url;
  if (isDemo() && !CFG.worker) {
    url = `https://finnhub.io/api/v1/stock/candle`
      + `?symbol=${symbol}&resolution=${resolution}&from=${from}&to=${to}`
      + `&token=${CFG.finnhubKey}`;
  } else {
    url = `${CFG.worker}/finnhub?symbol=${symbol}&tf=${tf}&n=${n}`;
  }

  const j = await (await fetch(url)).json();
  if (j.s !== 'ok') throw new Error(`Finnhub: ${j.s || 'error'}`);

  return j.t.map((t, i) => ({
    t: t * 1000,
    o: j.o[i], h: j.h[i], l: j.l[i], c: j.c[i], v: j.v[i]
  }));
}

// --- Resample: één basisfeed → alle horizons, sessie-geankerd ---
export function resample(bars, tfMin, anchorFn) {
  const out = []; const step = tfMin * 60000;
  let cur = null, bucket = -Infinity;
  for (const b of bars) {
    const anchor = anchorFn(b.t);
    const k = Math.floor((b.t - anchor) / step);
    const bucketKey = anchor + k * step;
    if (bucketKey !== bucket) {
      if (cur) out.push(cur);
      bucket = bucketKey;
      cur = { t: bucketKey, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v };
    } else {
      cur.h = Math.max(cur.h, b.h);
      cur.l = Math.min(cur.l, b.l);
      cur.c = b.c;
      cur.v += b.v;
    }
  }
  if (cur) out.push(cur);
  return out;
}

export function bySession(bars) {
  const m = new Map();
  for (const b of bars) {
    const d = etParts(b.t).date;
    if (!m.has(d)) m.set(d, []);
    m.get(d).push(b);
  }
  return m;
}
