import { CFG } from './config.js';
import { etParts } from './data.js';
import { detectPatterns, fuse, features } from './features.js';
import { opportunityCurve } from './model.js';

const W = CFG.tfWeights;

export function evaluate(symbol, bars, ctxAt, ds, live = false) {
  const i = bars.length - 1;
  const ctx = ctxAt(i);
  if (!ctx?.atrSeries?.[i]) return null;
  const c = bars[i], A = ctx.atrSeries[i];

  const scores = {};
  for (const tf of [5, 15, 60]) {
    const sub = ctx.resampled[tf];
    scores[tf] = fuse(detectPatterns(sub.bars, sub.ctx));
  }
  let fused = Object.entries(scores).reduce((s, [tf, v]) => s + W[tf] * v, 0);
  const signs = Object.values(scores).map(Math.sign);
  if (signs.every(s => s === signs[0] && s !== 0)) fused *= 1.15;
  else if (new Set(signs.filter(Boolean)).size > 1) fused *= 0.75;

  const pats = detectPatterns(bars, ctx);
  const dir = Math.sign(fused);
  if (!dir || Math.abs(fused) < 0.30 || !pats.length) {
    return {
      symbol, dir: 0, state: 'NONE',
      fused: +fused.toFixed(2), scores, patterns: [],
      t: c.t
    };
  }

  const ledge = ctx.ledges
    .filter(L => L.touches >= 2 && (dir > 0 ? L.hi < c.c : L.lo > c.c))
    .sort((a, b) => dir > 0 ? b.hi - a.hi : a.lo - b.lo)[0];
  const structStop = ledge ? (dir > 0 ? ledge.lo : ledge.hi) : c.c - dir * A;
  const S = Math.max(A * CFG.stopATR, Math.abs(c.c - structStop));
  const T = S * CFG.targetR;

  const oc = opportunityCurve(
    ds, features(bars, i, { ...ctx, fused }), dir, i, S, c.c
  );
  const best = oc.reduce((a, b) => b.lcb > a.lcb ? b : a);

  const { min } = etParts(c.t);
  // Crypto draait 24/7; voor aandelen: 09:35–15:50 ET
  const inSession = min >= 575 && min <= 950;
  const gates = {
    barClosed: !live,
    score: Math.abs(fused) >= 0.30,
    edge: best.lcb >= CFG.minLCB,
    sample: best.nEff >= CFG.minNeff,
    volume: ctx.rvol >= 1.2,
    ledge: !!ledge,
    session: true, // crypto 24/7; voor aandelen: inSession
  };
  const confirmed = Object.values(gates).every(Boolean);

  return {
    symbol, dir,
    state: confirmed ? 'CONFIRMED' : (gates.score ? 'DEVELOPING' : 'NONE'),
    fused: +fused.toFixed(2), scores,
    patterns: pats.map(p => p.name),
    entry: c.c, stop: c.c - dir * S, target: c.c + dir * T,
    R: CFG.targetR, timeStopBars: best.h, oc, best, gates,
    qty: Math.floor((100000 * CFG.riskPct / 100) / S),
    t: c.t
  };
}
