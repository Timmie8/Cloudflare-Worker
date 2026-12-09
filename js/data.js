import { CFG } from './config.js';

const mem = new Map();

// --- US/Eastern helpers ---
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

// --- Feed ---
export async function getBars(symbol, tf = CFG.baseTf, n = 3000) {
  if (!CFG.worker) {
    throw new Error('Worker URL ontbreekt. Deploy de Cloudflare Worker en vul CFG.worker in.');
  }

  const key = `${symbol}:${tf}`;
  const c = mem.get(key);
  if (c && Date.now() - c.at < CFG.pollMs)
    return { bars: c.bars, source: c.source, stale: false };

  let bars, source;

  // Probeer Yahoo via worker
  try {
    const r = await fetch(`${CFG.worker}/yahoo?symbol=${symbol}&tf=${tf}&n=${n}`);
    const j = await r.json();
    if (j.error) throw new Error(j.error);
    bars = j.bars;
    source = 'Yahoo Finance';
  } catch (e) {
    console.warn('Yahoo failed:', e.message);
  }

  // Fallback naar Finnhub als key aanwezig
  if (!bars?.length && CFG.finnhubKey) {
    try {
      const r = await fetch(`${CFG.worker}/finnhub?symbol=${symbol}&tf=${tf}&n=${n}`);
      const j = await r.json();
      if (j.error) throw new Error(j.error);
      bars = j.bars;
      source = 'Finnhub';
    } catch (e) {
      console.warn('Finnhub failed:', e.message);
    }
  }

  if (!bars?.length) {
    if (c) return { bars: c.bars, source: c.source, stale: true };
    throw new Error(`Geen data voor ${symbol}.`);
  }

  mem.set(key, { at: Date.now(), bars, source, stale: false });
  return { bars, source, stale: false };
}

// --- Resample ---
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
  return m;
}
