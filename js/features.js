import { CFG } from './config.js';

export const median = a => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
export const mean = a => a.reduce((s, x) => s + x, 0) / (a.length || 1);
export const sd = a => {
  const m = mean(a);
  return Math.sqrt(mean(a.map(x => (x - m) ** 2)));
};

export function atr(bars, len = CFG.atrLen) {
  const out = new Array(bars.length).fill(NaN);
  let acc = 0;
  for (let i = 1; i < bars.length; i++) {
    const tr = Math.max(
      bars[i].h - bars[i].l,
      Math.abs(bars[i].h - bars[i - 1].c),
      Math.abs(bars[i].l - bars[i - 1].c)
    );
    acc = i <= len ? acc + tr / len : (acc * (len - 1) + tr) / len;
    if (i >= len) out[i] = acc;
  }
  return out;
}

export function ema(vals, len) {
  const k = 2 / (len + 1); const out = []; let p = vals[0];
  for (let i = 0; i < vals.length; i++) {
    p = i ? vals[i] * k + p * (1 - k) : vals[i];
    out.push(p);
  }
  return out;
}

export function sessionVWAP(sess) {
  let pv = 0, vv = 0, pv2 = 0;
  return sess.map(b => {
    const tp = (b.h + b.l + b.c) / 3;
    pv += tp * b.v; vv += b.v; pv2 += tp * tp * b.v;
    const vwap = pv / (vv || 1);
    const sigma = Math.sqrt(Math.max(pv2 / (vv || 1) - vwap * vwap, 1e-12));
    return { vwap, sigma };
  });
}

export function rvolSeries(sessions, todayKey) {
  const today = sessions.get(todayKey) || [];
  const prev = [...sessions.keys()].filter(k => k < todayKey).slice(-20)
    .map(k => sessions.get(k));
  if (!prev.length) return today.map(() => 1);
  const cum = s => { let v = 0; return s.map(b => (v += b.v)); };
  const prevCum = prev.map(cum);
  const tc = cum(today);
  return today.map((b, i) => {
    const ref = median(prevCum
      .map(c => c[Math.min(i, c.length - 1)])
      .filter(Boolean));
    return ref ? tc[i] / ref : 1;
  });
}

// --- Volume Profile + Ledges ---
export function volumeProfile(bars, binSize, lo, hi) {
  const n = Math.max(1, Math.ceil((hi - lo) / binSize));
  const vol = new Float64Array(n);
  for (const b of bars) {
    const a = Math.max(0, Math.floor((b.l - lo) / binSize));
    const z = Math.min(n - 1, Math.floor((b.h - lo) / binSize));
    const w = b.v / (z - a + 1);
    for (let i = a; i <= z; i++) vol[i] += w;
  }
  return { lo, hi, binSize, vol, total: vol.reduce((s, x) => s + x, 0) };
}

function smooth(v, w = 3) {
  const o = new Float64Array(v.length), h = w >> 1;
  for (let i = 0; i < v.length; i++) {
    let s = 0, c = 0;
    for (let j = i - h; j <= i + h; j++)
      if (j >= 0 && j < v.length) { s += v[j]; c++; }
    o[i] = s / c;
  }
  return o;
}

export function findLedges(p, bars, { mult = 1.5, minBins = 2 } = {}) {
  const v = smooth(p.vol, 3);
  const med = median([...v].filter(x => x > 0)) || 1;
  const thr = med * mult;
  const price = i => p.lo + (i + 0.5) * p.binSize;
  const ledges = []; let s = -1;

  for (let i = 0; i <= v.length; i++) {
    const on = i < v.length && v[i] >= thr;
    if (on && s < 0) s = i;
    if (!on && s >= 0) {
      const e = i - 1;
      if (e - s + 1 >= minBins) {
        let poc = s, sum = 0;
        for (let j = s; j <= e; j++) {
          sum += v[j];
          if (v[j] > v[poc]) poc = j;
        }
        const lo = price(s) - p.binSize / 2;
        const hi = price(e) + p.binSize / 2;
        const touches = bars.filter(b =>
          b.l <= hi && b.h >= lo && (b.c > hi || b.c < lo)
        ).length;
        ledges.push({ lo, hi, poc: price(poc), share: sum / (p.total || 1), touches });
      }
      s = -1;
    }
  }
  const gaps = [];
  for (let i = 1; i < ledges.length; i++) {
    const a = ledges[i - 1].hi, b = ledges[i].lo;
    const ia = Math.floor((a - p.lo) / p.binSize);
    const ib = Math.floor((b - p.lo) / p.binSize);
    if (ib - ia < 3) continue;
    const seg = [...v.slice(ia, ib)];
    if (mean(seg) < med * 0.6) gaps.push({ lo: a, hi: b, width: b - a });
  }
  return { ledges, gaps, med };
}

// --- Pattern detection ---
export function detectPatterns(bars, ctx) {
  const i = bars.length - 1; if (i < 25) return [];
  const c = bars[i], p = bars[i - 1];
  const { atr: A, vwap, sigma, ledges, gaps, rvol, trending } = ctx;
  const rng = Math.max(c.h - c.l, 1e-9);
  const body = Math.abs(c.c - c.o);
  const w = b => (trending ? 2 : 1) * b;
  const out = [];

  const win = bars.slice(-21, -1);
  const lo20 = Math.min(...win.map(x => x.l));
  const hi20 = Math.max(...win.map(x => x.h));

  if (c.l < lo20 && c.c > lo20 && (c.c - c.l) / rng > 0.6)
    out.push({ name: 'sweep_reclaim', dir: 1, q: w(0.75) });
  if (c.h > hi20 && c.c < hi20 && (c.h - c.c) / rng > 0.6)
    out.push({ name: 'sweep_reclaim', dir: -1, q: w(0.75) });

  const last12 = bars.slice(-12);
  const bw = (Math.max(...last12.map(x => x.h))
    - Math.min(...last12.map(x => x.l))) / (A || 1);
  if (bw < 0.9 && rvol > 1.3) {
    const hi11 = Math.max(...last12.slice(0, -1).map(x => x.h));
    const lo11 = Math.min(...last12.slice(0, -1).map(x => x.l));
    if (c.c > hi11) out.push({ name: 'compression_break', dir: 1, q: w(0.65) });
    if (c.c < lo11) out.push({ name: 'compression_break', dir: -1, q: w(0.65) });
  }

  for (const L of ledges) {
    if (L.touches < 2) continue;
    if (c.l <= L.hi && c.l >= L.lo - 0.3 * A && c.c > L.hi && c.c > c.o)
      out.push({ name: 'ledge_hold', dir: 1, q: 0.7, level: L.hi });
    if (c.h >= L.lo && c.h <= L.hi + 0.3 * A && c.c < L.lo && c.c < c.o)
      out.push({ name: 'ledge_hold', dir: -1, q: 0.7, level: L.lo });
  }

  for (const g of gaps) {
    if (c.c > g.lo && c.c < g.hi && body / rng > 0.6) {
      const dir = c.c > c.o ? 1 : -1;
      out.push({ name: 'lvn_traverse', dir, q: w(0.6), target: dir > 0 ? g.hi : g.lo });
    }
  }

  const z = sigma ? (c.c - vwap) / sigma : 0;
  if (z > 2 && c.c < c.o && p.c > p.o)
    out.push({ name: 'vwap_reversion', dir: -1, q: trending ? 0.3 : 0.7 });
  if (z < -2 && c.c > c.o && p.c < p.o)
    out.push({ name: 'vwap_reversion', dir: 1, q: trending ? 0.3 : 0.7 });

  return out;
}

export const fuse = pats => pats.length
  ? pats.reduce((s, p) => s + p.dir * p.q, 0) / pats.reduce((s, p) => s + p.q, 0)
  : 0;

// --- 18-dim feature vector ---
export function features(bars, i, ctx) {
  const c = bars[i].c, A = ctx.atrSeries[i] || 1e-9;
  const r = n => i >= n ? (c - bars[i - n].c) / A : 0;
  const win = bars.slice(Math.max(0, i - 20), i);
  const hi = Math.max(...win.map(x => x.h));
  const lo = Math.min(...win.map(x => x.l));
  const near = ctx.ledges.reduce((best, L) => {
    const d = Math.min(Math.abs(c - L.lo), Math.abs(c - L.hi));
    return d < best.d ? { d, L } : best;
  }, { d: 9e9, L: null });
  const gap = ctx.gaps.find(g => c > g.lo && c < g.hi);
  const rng = Math.max(bars[i].h - bars[i].l, 1e-9);
  const tod = (ctx.minuteOfDay || 0) / 390;

  return [
    r(1), r(3), r(6), r(12),
    (c - ctx.vwap) / A,
    ctx.sigma ? (c - ctx.vwap) / ctx.sigma : 0,
    Math.log(Math.max(ctx.rvol, 0.1)),
    (A / c) * 100,
    (c - lo) / Math.max(hi - lo, 1e-9),
    near.d / A,
    near.L ? near.L.share : 0,
    gap ? gap.width / A : 0,
    (ctx.emaFast[i] - ctx.emaSlow[i]) / A,
    Math.sin(2 * Math.PI * tod),
    Math.cos(2 * Math.PI * tod),
    rng / A,
    Math.abs(bars[i].c - bars[i].o) / rng,
    (hi - c) / A
  ];
}
