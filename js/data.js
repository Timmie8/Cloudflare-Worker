import { CFG } from './config.js';

const mem = new Map();

export async function getBars(symbol, tf = CFG.baseTf, n = 3000) {
  const key = `${symbol}:${tf}`;
  const c = mem.get(key);
  if (c && Date.now() - c.at < CFG.pollMs) return c.bars;

  let bars;
  try {
    const r = await fetch(`${CFG.worker}/bars?symbol=${symbol}&tf=${tf}&n=${n}`);
    const j = await r.json();
    if (!j.bars?.length) throw new Error(j.error);
    bars = j.bars;
    localStorage.setItem('lf:' + key, JSON.stringify({ at: Date.now(), bars }));
  } catch (e) {
    const s = localStorage.getItem('lf:' + key);
    if (!s) throw e;
    bars = JSON.parse(s).bars;            // offline/stale fallback, UI moet dit tonen
  }
  mem.set(key, { at: Date.now(), bars });
  return bars;
}

// Eén basisfeed → alle horizons. Sessie-geankerde buckets, geen UTC-drift.
export function resample(bars, tfMin, sessionStartMs) {
  const out = []; const step = tfMin * 60000;
  let cur = null, bucket = -1;
  for (const b of bars) {
    const anchor = sessionStartMs(b.t);
    const k = Math.floor((b.t - anchor) / step);
    if (k !== bucket) {
      if (cur) out.push(cur);
      bucket = k;
      cur = { t: anchor + k * step, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v };
    } else {
      cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l);
      cur.c = b.c; cur.v += b.v;
    }
  }
  if (cur) out.push(cur);
  return out;
}

// --- US/Eastern helpers (DST-veilig) ---
const etFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', hour12: false,
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
});
export function etParts(t) {
  const p = Object.fromEntries(etFmt.formatToParts(t).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, min: (+p.hour % 24) * 60 + +p.minute };
}
export function sessionStart(t) {           // 09:30 ET van die dag, in epoch ms
  const { date, min } = etParts(t);
  const guess = Date.parse(date + 'T13:30:00Z');   // grove gok, dan corrigeren
  const g = etParts(guess).min;
  return guess + (570 - g) * 60000 - (min < 0 ? 0 : 0);
}
export const bySession = bars => {
  const m = new Map();
  for (const b of bars) {
    const d = etParts(b.t).date;
    (m.get(d) || m.set(d, []).get(d)).push(b);
  }
  return m;
};
