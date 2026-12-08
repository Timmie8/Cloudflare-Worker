import { CFG } from './config.js';
import { mean, sd, features } from './features.js';

// Labels: stop eerst checken bij intrabar-ambiguïteit (conservatief)
function label(bars, i, dir, S, T, h) {
  const e = bars[i].c;
  for (let j = i + 1; j <= Math.min(i + h, bars.length - 1); j++) {
    const b = bars[j];
    if (dir > 0) {
      if (b.l <= e - S) return -1;
      if (b.h >= e + T) return T / S;
    } else {
      if (b.h >= e + S) return -1;
      if (b.l <= e - T) return T / S;
    }
  }
  const j = Math.min(i + h, bars.length - 1);
  return dir * (bars[j].c - e) / S;
}

export function buildDataset(bars, ctxAt) {
  const ds = { X: [], meta: [], y: {} };
  CFG.horizons.forEach(h => ds.y[h] = []);
  const maxH = Math.max(...CFG.horizons);
  for (let i = 60; i < bars.length - maxH - 1; i++) {
    const ctx = ctxAt(i); if (!ctx?.atrSeries[i]) continue;
    // richting van de historische context: teken van de fused score op dat moment
    const dir = Math.sign(ctx.fused ?? 0) || 1;
    const S = ctx.atrSeries[i] * CFG.stopATR, T = S * CFG.targetR;
    ds.X.push(features(bars, i, ctx));
    ds.meta.push({ i, dir, S });
    for (const h of CFG.horizons) ds.y[h].push(label(bars, i, dir, S, T, h));
  }
  // z-score stats uitsluitend uit de dataset (geen toekomst in de features zelf)
  ds.mu = ds.X[0].map((_, j) => mean(ds.X.map(r => r[j])));
  ds.sd = ds.X[0].map((_, j) => sd(ds.X.map(r => r[j])) || 1);
  ds.Z = ds.X.map(r => r.map((v, j) => (v - ds.mu[j]) / ds.sd[j]));
  return ds;
}

export function opportunityCurve(ds, xNow, dir, iNow, stopDist, price) {
  const z = xNow.map((v, j) => (v - ds.mu[j]) / ds.sd[j]);
  const embargo = Math.max(...CFG.horizons) * 2;
  const cand = [];
  for (let k = 0; k < ds.Z.length; k++) {
    if (Math.abs(ds.meta[k].i - iNow) <= embargo) continue;   // purge + embargo
    let d = 0; const zk = ds.Z[k];
    for (let j = 0; j < z.length; j++) d += (z[j] - zk[j]) ** 2;
    cand.push({ k, d: Math.sqrt(d) });
  }
  cand.sort((a, b) => a.d - b.d);
  const nn = cand.slice(0, CFG.k);
  const costR = (price * CFG.costBps / 10000) / stopDist;

  return CFG.horizons.map(h => {
    const wsum = nn.reduce((s, n) => s + 1 / (n.d + 0.1), 0) || 1;
    const rs = nn.map(n => ({ r: ds.y[h][n.k] * dir * ds.meta[n].dir, w: 1 / (n.d + 0.1) }));
    const m = rs.reduce((s, x) => s + x.r * x.w, 0) / wsum;
    const s = Math.sqrt(rs.reduce((a, x) => a + x.w * (x.r - m) ** 2, 0) / wsum);
    const nEff = Math.max(1, nn.length / Math.max(1, h / 3));  // overlap-deflator
    const net = m - costR;
    return {
      h, minutes: h * CFG.baseTf, mean: net,
      lcb: net - CFG.confZ * s / Math.sqrt(nEff),
      p: rs.filter(x => x.r > 0).length / rs.length,
      nEff: Math.round(nEff), costR
    };
  });
}

// Price-OC: optimale limietafstand vanaf mid
export function priceCurve(ecBest, atrH, price, stopDist) {
  const out = [];
  for (let bps = 0; bps <= 40; bps += 2) {
    const d = price * bps / 10000;
    const pTouch = Math.exp(-d / (0.6 * atrH));
    out.push({ bps, ec: pTouch * (ecBest + d / stopDist) - (1 - pTouch) * 0.15 });
  }
  return out;
}
