import { CFG, symbols, isDemo } from './config.js';
import { getBars, resample, bySession, etParts, sessionStart } from './data.js';
import {
  atr, ema, sessionVWAP, rvolSeries,
  volumeProfile, findLedges, detectPatterns, fuse, features
} from './features.js';
import { buildDataset } from './model.js';
import { evaluate } from './signals.js';
import { mountChart, render, drawOC } from './ui.js';

const $ = id => document.getElementById(id);
const view = mountChart($('chart'));

// Symbol selector
const sel = $('symbol');
symbols().forEach((s, i) => {
  const o = document.createElement('option');
  o.value = s; o.textContent = s;
  if (i === 0) o.selected = true;
  sel.appendChild(o);
});

let currentSymbol = sel.value;
let currentBars = null;
let currentCtx = null;
let currentDs = null;

// --- De lijm: ctxAt(i) bouwt de volledige context voor bar i ---
function buildCtxAt(bars) {
  const A = atr(bars, CFG.atrLen);
  const emaFast = ema(bars.map(b => b.c), 9);
  const emaSlow = ema(bars.map(b => b.c), 21);
  const sessions = bySession(bars);
  const todayKey = [...sessions.keys()].pop();
  const rvolAll = rvolSeries(sessions, todayKey);

  // Cache volume profiel per 6 bars (snelheid)
  const profileCache = new Map();
  function profileAt(i) {
    const bucket = Math.floor(i / 6) * 6;
    if (profileCache.has(bucket)) return profileCache.get(bucket);
    const start = Math.max(0, i - CFG.profileSessions * 78); // 78 = 5m bars/dag
    const slice = bars.slice(start, i + 1);
    if (slice.length < 20) return null;
    const hi = Math.max(...slice.map(b => b.h));
    const lo = Math.min(...slice.map(b => b.l));
    const binSize = Math.max(A[i] * CFG.binATR, 1e-9);
    const p = volumeProfile(slice, binSize, lo, hi);
    const result = findLedges(p, slice);
    profileCache.set(bucket, result);
    // Houd cache klein
    if (profileCache.size > 50) {
      const first = [...profileCache.keys()][0];
      profileCache.delete(first);
    }
    return result;
  }

  // Resampled bars per horizon (5m basis → 15m, 60m)
  function resampledAt(i) {
    const slice = bars.slice(0, i + 1);
    const r15 = resample(slice, 15, sessionStart);
    const r60 = resample(slice, 60, sessionStart);
    const ctxFor = (sub, tfMin) => {
      const j = sub.length - 1; if (j < 25) return null;
      const subA = atr(sub, CFG.atrLen);
      const subSessions = bySession(sub);
      const subToday = [...subSessions.keys()].pop();
      const subRvol = rvolSeries(subSessions, subToday);
      const subVwap = sessionVWAP(subSessions.get(subToday) || []);
      const last = sub[j];
      const subHi = Math.max(...sub.slice(-60).map(b => b.h));
      const subLo = Math.min(...sub.slice(-60).map(b => b.l));
      const trending = Math.abs(emaFast[i] - emaSlow[i]) > A[i] * 0.5;
      return {
        atrSeries: subA, atr: subA[j],
        vwap: subVwap[j]?.vwap ?? last.c,
        sigma: subVwap[j]?.sigma ?? subA[j],
        rvol: subRvol[j] ?? 1,
        ledges: [], gaps: [],   // ledges alleen op 5m
        minuteOfDay: etParts(last.t).min,
        emaFast: ema(sub.map(b => b.c), 9),
        emaSlow: ema(sub.map(b => b.c), 21),
        trending,
      };
    };
    return {
      15: { bars: r15, ctx: ctxFor(r15, 15) },
      60: { bars: r60, ctx: ctxFor(r60, 60) }
    };
  }

  return function ctxAt(i) {
    if (i < 60 || !A[i]) return null;
    const prof = profileAt(i);
    const todaySess = sessions.get(todayKey) || [];
    const vwapSeries = sessionVWAP(todaySess);
    const vwapNow = vwapSeries.find(v => v) || { vwap: bars[i].c, sigma: A[i] };
    const trending = Math.abs(emaFast[i] - emaSlow[i]) > A[i] * 0.5;
    return {
      atrSeries: A, atr: A[i],
      vwap: vwapNow.vwap, sigma: vwapNow.sigma,
      rvol: rvolAll[i] ?? 1,
      ledges: prof?.ledges || [],
      gaps: prof?.gaps || [],
      minuteOfDay: etParts(bars[i].t).min,
      emaFast, emaSlow, trending,
      resampled: resampledAt(i),
      fused: 0, // wordt ingevuld door evaluate
    };
  };
}

async function refresh() {
  try {
    const { bars, source, stale } = await getBars(currentSymbol);
    currentBars = bars;
    $('feed').textContent = `${source}${stale ? ' (stale)' : ''}`;
    if (stale) $('feed').classList.add('stale'); else $('feed').classList.remove('stale');

    const ctxAt = buildCtxAt(bars);
    currentCtx = ctxAt;

    // Dataset bouwen
    currentDs = buildDataset(bars, i => {
      const c = ctxAt(i);
      if (!c) return null;
      // fused score op dat punt (voor label-richting)
      const pats = detectPatterns(bars.slice(0, i + 1), c);
      c.fused = fuse(pats);
      return c;
    });

    // Live evaluate
    const sig = currentDs ? evaluate(currentSymbol, bars, ctxAt, currentDs, false) : null;
    const lastCtx = ctxAt(bars.length - 1);

    render(view, bars, sig, lastCtx);
    drawOC($('oc'), sig?.oc || []);
    updatePanel(sig, lastCtx);
    $('ts').textContent = new Date().toLocaleTimeString();
  } catch (e) {
    console.error(e);
    $('feed').textContent = 'error: ' + e.message;
  }
}

function updatePanel(sig, ctx) {
  const state = $('state');
  state.className = 'pill ' + (sig?.state || 'none').toLowerCase();
  state.textContent = sig?.state || '—';

  $('s5').textContent = sig?.scores?.[5]?.toFixed(2) ?? '—';
  $('s15').textContent = sig?.scores?.[15]?.toFixed(2) ?? '—';
  $('s60').textContent = sig?.scores?.[60]?.toFixed(2) ?? '—';
  $('sf').textContent = sig?.fused?.toFixed(2) ?? '—';

  $('entry').textContent = sig?.entry?.toFixed(2) ?? '—';
  $('stop').textContent = sig?.stop?.toFixed(2) ?? '—';
  $('target').textContent = sig?.target?.toFixed(2) ?? '—';
  $('tstop').textContent = sig ? `${sig.timeStopBars * CFG.baseTf}m` : '—';
  $('pats').textContent = sig?.patterns?.join(', ') || '—';

  const gates = $('gates');
  gates.innerHTML = '';
  if (sig?.gates) {
    Object.entries(sig.gates).forEach(([k, v]) => {
      const s = document.createElement('span');
      s.className = v ? 'on' : 'off';
      s.title = k;
      gates.appendChild(s);
    });
  }

  $('best').textContent = sig?.best
    ? `${sig.best.minutes}m · LCB ${sig.best.lcb.toFixed(2)}R · n=${sig.best.nEff}`
    : '—';
}

sel.addEventListener('change', () => {
  currentSymbol = sel.value;
  refresh();
});
$('refresh').addEventListener('click', refresh);

refresh();
setInterval(refresh, isDemo() ? CFG.demoPollMs : CFG.pollMs);
