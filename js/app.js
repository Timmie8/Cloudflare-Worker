import { CFG } from './config.js';
import { getBars, resample, bySession, etParts, sessionStart } from './data.js';
import {
  atr, ema, sessionVWAP, rvolSeries,
  volumeProfile, findLedges, detectPatterns, fuse, features
} from './features.js';
import { buildDataset } from './model.js';
import { evaluate } from './signals.js';
import { mountChart, render, drawOC } from './ui.js';

const $ = (id) => document.getElementById(id);

const view = mountChart($('chart'));

const symbolInput = $('symbol');
const datalist = $('symbols');

CFG.symbols.forEach((s) => {
  const o = document.createElement('option');
  o.value = s;
  datalist.appendChild(o);
});

let currentSymbol = symbolInput.value || 'AAPL';
symbolInput.value = currentSymbol;

symbolInput.addEventListener('change', () => {
  const sym = symbolInput.value.toUpperCase().trim();
  if (!sym) return;
  if (!/^[A-Z]{1,5}$/.test(sym) && !sym.endsWith('USDT')) {
    alert('Ongeldig symbool. Gebruik bijv. AAPL, NVDA of BTCUSDT');
    symbolInput.value = currentSymbol;
    return;
  }
  currentSymbol = sym;
  refresh();
});

symbolInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    symbolInput.dispatchEvent(new Event('change'));
  }
});

function buildCtxAt(bars) {
  const A = atr(bars, CFG.atrLen);
  const emaFast = ema(bars.map(b => b.c), 9);
  const emaSlow = ema(bars.map(b => b.c), 21);
  const sessions = bySession(bars);
  const todayKey = [...sessions.keys()].pop();
  const rvolAll = rvolSeries(sessions, todayKey);

  const profileCache = new Map();

  function profileAt(i) {
    const bucket = Math.floor(i / 6) * 6;
    if (profileCache.has(bucket)) return profileCache.get(bucket);
    const start = Math.max(0, i - CFG.profileSessions * 78);
    const slice = bars.slice(start, i + 1);
    if (slice.length < 20) return null;
    const hi = Math.max(...slice.map(b => b.h));
    const lo = Math.min(...slice.map(b => b.l));
    const binSize = Math.max(A[i] * CFG.binATR, 1e-9);
    const p = volumeProfile(slice, binSize, lo, hi);
    const result = findLedges(p, slice);
    profileCache.set(bucket, result);
    if (profileCache.size > 50) {
      const first = [...profileCache.keys()][0];
      profileCache.delete(first);
    }
    return result;
  }

  function resampledAt(i) {
    const slice = bars.slice(0, i + 1);
    const r15 = resample(slice, 15, sessionStart);
    const r60 = resample(slice, 60, sessionStart);

    function ctxFor(sub) {
      const j = sub.length - 1;
      if (j < 25) return null;
      const subA = atr(sub, CFG.atrLen);
      const subSessions = bySession(sub);
      const subToday = [...subSessions.keys()].pop();
      const subRvol = rvolSeries(subSessions, subToday);
      const subVwap = sessionVWAP(subSessions.get(subToday) || []);
      const last = sub[j];
      const trending = Math.abs(emaFast[i] - emaSlow[i]) > A[i] * 0.5;
      return {
        atrSeries: subA, atr: subA[j],
        vwap: subVwap[j]?.vwap ?? last.c,
        sigma: subVwap[j]?.sigma ?? subA[j],
        rvol: subRvol[j] ?? 1,
        ledges: [], gaps: [],
        minuteOfDay: etParts(last.t).min,
        emaFast: ema(sub.map(b => b.c), 9),
        emaSlow: ema(sub.map(b => b.c), 21),
        trending,
      };
    }

    return {
      15: { bars: r15, ctx: ctxFor(r15) },
      60: { bars: r60, ctx: ctxFor(r60) }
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
      fused: 0,
    };
  };
}

async function refresh() {
  try {
    const { bars, source, stale } = await getBars(currentSymbol);
    if (!bars || !bars.length) throw new Error('Geen data ontvangen');

    const sourceLabel = {
      'Binance': 'Binance',
      'Twelve Data': 'Twelve Data'
    }[source] || source;
    
    $('feed').textContent = `${sourceLabel}${stale ? ' (stale)' : ''}`;
    $('feed').style.color = stale ? '#9e6a03' : '';

    const ctxAt = buildCtxAt(bars);

    const currentDs = buildDataset(bars, (i) => {
      const c = ctxAt(i);
      if (!c) return null;
      const pats = detectPatterns(bars.slice(0, i + 1), c);
      c.fused = fuse(pats);
      return c;
    });

    // DEBUG: Check of de dataset daadwerkelijk data bevat
    console.log('Dataset size:', currentDs ? currentDs.X.length : 0, 'bars');

    const sig = currentDs ? evaluate(currentSymbol, bars, ctxAt, currentDs, false) : null;
    const lastCtx = ctxAt(bars.length - 1);

    render(view, bars, sig, lastCtx);
    drawOC($('oc'), sig?.oc || []);
    updatePanel(sig, lastCtx);
    $('ts').textContent = new Date().toLocaleTimeString();
  } catch (e) {
    console.error(e);
    $('feed').textContent = 'fout: ' + e.message;
    $('feed').style.color = '#ef5350';
  }
}

function updatePanel(sig, ctx) {
  // Veilige fallback als sig null is
  if (!sig) sig = { state: 'NONE', scores: {}, fused: 0, oc: [], best: null, gates: {} };

  const state = $('state');
  state.className = 'pill ' + (sig.state || 'none').toLowerCase();
  state.textContent = sig.state || '—';

  $('s5').textContent = sig.scores[5] !== undefined ? sig.scores[5].toFixed(2) : '—';
  $('s15').textContent = sig.scores[15] !== undefined ? sig.scores[15].toFixed(2) : '—';
  $('s60').textContent = sig.scores[60] !== undefined ? sig.scores[60].toFixed(2) : '—';
  $('sf').textContent = sig.fused !== undefined ? sig.fused.toFixed(2) : '—';

  $('entry').textContent = sig.entry !== undefined ? sig.entry.toFixed(2) : '—';
  $('stop').textContent = sig.stop !== undefined ? sig.stop.toFixed(2) : '—';
  $('target').textContent = sig.target !== undefined ? sig.target.toFixed(2) : '—';
  $('tstop').textContent = sig.timeStopBars ? `${sig.timeStopBars * CFG.baseTf}m` : '—';
  $('pats').textContent = sig.patterns && sig.patterns.length ? sig.patterns.join(', ') : '—';

  const gates = $('gates');
  gates.innerHTML = '';
  if (sig.gates) {
    Object.entries(sig.gates).forEach(([k, v]) => {
      const s = document.createElement('span');
      s.className = v ? 'on' : 'off';
      s.title = k;
      gates.appendChild(s);
    });
  }

  $('best').textContent = sig.best
    ? `${sig.best.minutes}m · LCB ${sig.best.lcb.toFixed(2)}R · n=${sig.best.nEff}`
    : 'Wacht op data...';
}

$('refresh').addEventListener('click', refresh);
refresh();
setInterval(refresh, CFG.pollMs);
