import { CFG } from './config.js';
import { etParts } from './data.js';
import { detectPatterns, fuse, features } from './features.js';
import { opportunityCurve } from './model.js';

const W = CFG.tfWeights;

export function evaluate(symbol, bars, ctxAt, ds, live = false) {
  const i = bars.length - 1;
  const ctx = ctxAt(i);
  
  // Veiligheidscheck: als ctx niet compleet is, stop dan direct
  if (!ctx || !ctx.atrSeries || !ctx.atrSeries[i]) {
    return null;
  }
  
  const c = bars[i];
  const A = ctx.atrSeries[i];

  const scores = {};
  
  // 5m is de basis, die evalueren we direct op `bars`
  scores[5] = fuse(detectPatterns(bars, ctx));
  
  // 15m en 60m komen uit de resampled data
  for (const tf of [15, 60]) {
    const sub = ctx.resampled ? ctx.resampled[tf] : null;
    if (sub && sub.bars && sub.ctx) {
      scores[tf] = fuse(detectPatterns(sub.bars, sub.ctx));
    } else {
      // Fallback: als er nog niet genoeg data is voor 15m/60m, gebruik de 5m score
      scores[tf] = scores[5];
    }
  }

  // Bereken de gewogen fused score
  let fused = Object.entries(scores).reduce((s, [tf, v]) => s + (W[tf] || 0) * v, 0);
  
  const signs = Object.values(scores).map(Math.sign).filter(s => s !== 0);
  if (signs.length > 0 && signs.every(s => s === signs[0])) {
    fused *= 1.15; // Bonus voor multi-timeframe alignment
  } else if (new Set(signs).size > 1) {
    fused *= 0.75; // Malus voor conflicting timeframes
  }

  const pats = detectPatterns(bars, ctx);
  const dir = Math.sign(fused);
  
  // Geen duidelijk signaal?
  if (!dir || Math.abs(fused) < 0.30 || !pats.length) {
    return {
      symbol, dir: 0, state: 'NONE',
      fused: +fused.toFixed(2), scores, patterns: [],
      t: c.t
    };
  }

  // Stop-loss bepalen op basis van ledge of ATR
  const ledges = ctx.ledges || [];
  const ledge = ledges
    .filter(L => L.touches >= 2 && (dir > 0 ? L.hi < c.c : L.lo > c.c))
    .sort((a, b) => dir > 0 ? b.hi - a.hi : a.lo - b.lo)[0];
    
  const structStop = ledge ? (dir > 0 ? ledge.lo : ledge.hi) : c.c - dir * A;
  const S = Math.max(A * CFG.stopATR, Math.abs(c.c - structStop));
  const T = S * CFG.targetR;

  // ML Opportunity Curve
  const oc = opportunityCurve(
    ds, features(bars, i, { ...ctx, fused }), dir, i, S, c.c
  );
  const best = oc.reduce((a, b) => b.lcb > a.lcb ? b : a);

  const { min } = etParts(c.t);
  const inSession = min >= 575 && min <= 950; // 09:35 - 15:50 ET
  
  const gates = {
    barClosed: !live,
    score: Math.abs(fused) >= 0.30,
    edge: best && best.lcb >= CFG.minLCB,
    sample: best && best.nEff >= CFG.minNeff,
    volume: (ctx.rvol || 0) >= 1.2,
    ledge: !!ledge,
    session: true, // Voor crypto altijd true, voor aandelen kun je `inSession` gebruiken
  };
  
  const confirmed = Object.values(gates).every(Boolean);

  return {
    symbol, dir,
    state: confirmed ? 'CONFIRMED' : (gates.score ? 'DEVELOPING' : 'NONE'),
    fused: +fused.toFixed(2), scores,
    patterns: pats.map(p => p.name),
    entry: c.c, stop: c.c - dir * S, target: c.c + dir * T,
    R: CFG.targetR, timeStopBars: best ? best.h : 0, oc, best, gates,
    qty: Math.floor((100000 * CFG.riskPct / 100) / S),
    t: c.t
  };
}
