import { CFG } from './config.js';
import { etParts } from './data.js';
import { detectPatterns, fuse, features } from './features.js';
import { opportunityCurve } from './model.js';

const W = CFG.tfWeights;

export function evaluate(symbol, bars, ctxAt, ds, live = false) {
  const i = bars.length - 1;
  const ctx = ctxAt(i);
  
  if (!ctx || !ctx.atrSeries || !ctx.atrSeries[i]) {
    return { symbol, state: 'NONE', scores: {}, fused: 0, oc: [], best: null, gates: {} };
  }
  
  const c = bars[i];
  const A = ctx.atrSeries[i];

  const scores = {};
  scores[5] = fuse(detectPatterns(bars, ctx));
  
  for (const tf of [15, 60]) {
    const sub = ctx.resampled ? ctx.resampled[tf] : null;
    if (sub && sub.bars && sub.ctx) {
      scores[tf] = fuse(detectPatterns(sub.bars, sub.ctx));
    } else {
      scores[tf] = scores[5];
    }
  }

  let fused = Object.entries(scores).reduce((s, [tf, v]) => s + (W[tf] || 0) * v, 0);
  
  const signs = Object.values(scores).map(Math.sign).filter(s => s !== 0);
  if (signs.length > 0 && signs.every(s => s === signs[0])) {
    fused *= 1.15;
  } else if (new Set(signs).size > 1) {
    fused *= 0.75;
  }

  const pats = detectPatterns(bars, ctx);
  const dir = Math.sign(fused) || 1; // Fallback naar 1 als fused 0 is

  // Bepaal stop/target voor de OC berekening
  const ledges = ctx.ledges || [];
  const ledge = ledges
    .filter(L => L.touches >= 2 && (dir > 0 ? L.hi < c.c : L.lo > c.c))
    .sort((a, b) => dir > 0 ? b.hi - a.hi : a.lo - b.lo)[0];
    
  const structStop = ledge ? (dir > 0 ? ledge.lo : ledge.hi) : c.c - dir * A;
  const S = Math.max(A * CFG.stopATR, Math.abs(c.c - structStop));
  const T = S * CFG.targetR;

  // Bereken ALTIJD de Opportunity Curve, ook als er geen signaal is
  let oc = [];
  let best = null;
  if (ds && ds.X && ds.X.length > 0) {
    oc = opportunityCurve(ds, features(bars, i, { ...ctx, fused }), dir, i, S, c.c);
    best = oc.reduce((a, b) => (b.lcb > a.lcb ? b : a), oc[0]);
  }

  const { min } = etParts(c.t);
  const inSession = min >= 575 && min <= 950;
  
  const gates = {
    barClosed: !live,
    score: Math.abs(fused) >= 0.30,
    edge: best ? best.lcb >= CFG.minLCB : false,
    sample: best ? best.nEff >= CFG.minNeff : false,
    volume: (ctx.rvol || 0) >= 1.2,
    ledge: !!ledge,
    session: true,
  };
  
  const confirmed = Object.values(gates).every(Boolean);
  const state = confirmed ? 'CONFIRMED' : (gates.score ? 'DEVELOPING' : 'NONE');

  return {
    symbol, dir, state,
    fused: +fused.toFixed(2), scores,
    patterns: pats.map(p => p.name),
    entry: c.c, stop: c.c - dir * S, target: c.c + dir * T,
    R: CFG.targetR, timeStopBars: best ? best.h : 0, 
    oc, best, gates,
    qty: Math.floor((100000 * CFG.riskPct / 100) / S),
    t: c.t
  };
}
