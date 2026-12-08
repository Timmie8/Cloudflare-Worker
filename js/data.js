import { CFG, isDemo } from './config.js';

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

// --- Feed ---
export async function getBars(symbol, tf = CFG.baseTf, n = 3000) {
  const key = `${symbol}:${tf}`;
  const c = mem.get(key);
  if (c && Date.now() - c.at < (isDemo() ? CFG.demoPollMs : CFG.pollMs))
    return { bars: c.bars, source: c.source, stale: false };

  let bars, source;
  try {
    if (isDemo()) {
      bars = await binance(symbol, tf, n);
      source = 'binance';
    } else {
      const r = await fetch(`${CFG.worker}/bars?symbol=${symbol}&tf=${tf}&n=${n}`);
      const j = await r.json();
      if (!j.bars?.length) throw new Error(j.error || 'no bars');
      bars = j.bars; source = j.source;
    }
    mem.set(key, { at: Date.now(), bars, source, stale: false });
    return { bars, source, stale: false };
  } catch (e) {
    if (c) return { bars: c.bars, source: c.source, stale: true };
    throw e;
  }
}

async function binance(symbol, tf, n) {
  const url = `https://api.binance.com/api/v3/klines`
    + `?symbol=${symbol}&interval=${tf}m&limit=${Math.min(n, 1000)}`;
  const j = await (await fetch(url)).json();
  if (!Array.isArray(j)) throw new Error('Binance: ongeldig symbool of API-fout');
  return j.map(k => ({
    t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5]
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
