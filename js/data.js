import { CFG } from './config.js';

const mem = new Map();

const etFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hour12: false,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit'
});

export function etParts(t) {
  const parts = etFmt.formatToParts(t);
  const p = {};
  for (const x of parts) {
    p[x.type] = x.value;
  }
  return {
    date: p.year + '-' + p.month + '-' + p.day,
    min: (parseInt(p.hour, 10) % 24) * 60 + parseInt(p.minute, 10)
  };
}

export function sessionStart(t) {
  const parts = etParts(t);
  const date = parts.date;
  const guess = Date.parse(date + 'T13:30:00Z');
  const g = etParts(guess).min;
  return guess + (570 - g) * 60000;
}

export async function getBars(symbol, tf, n) {
  if (tf === undefined) tf = CFG.baseTf;
  if (n === undefined) n = 3000;

  const key = symbol + ':' + tf;
  const cached = mem.get(key);

  if (cached && Date.now() - cached.at < CFG.pollMs) {
    return { bars: cached.bars, source: cached.source, stale: false };
  }

  let bars = null;
  let source = null;

  // Yahoo Finance via CORS proxy
  try {
    const range = tf <= 5 ? '5d' : '1mo';
    const yahooUrl = 'https://query1.finance.yahoo.com/v8/finance/chart/' 
      + symbol + '?interval=' + tf + 'm&range=' + range;
    
    // Gebruik publieke CORS proxy (geen worker nodig)
    const proxyUrl = 'https://api.allorigins.win/raw?url=' + encodeURIComponent(yahooUrl);
    
    const r = await fetch(proxyUrl);
    const j = await r.json();
    
    const result = j.chart && j.chart.result && j.chart.result[0];
    if (!result) {
      throw new Error('geen data');
    }
    
    const q = result.indicators.quote[0];
    bars = result.timestamp.map(function(t, i) {
      return {
        t: t * 1000,
        o: q.open[i],
        h: q.high[i],
        l: q.low[i],
        c: q.close[i],
        v: q.volume[i] || 0
      };
    }).filter(function(b) {
      return b.o != null && b.h != null;
    });
    
    source = 'Yahoo Finance';
  } catch (e) {
    console.warn('Yahoo failed:', e.message);
  }

  // Fallback naar Finnhub als key aanwezig
  if ((!bars || !bars.length) && CFG.finnhubKey) {
    try {
      const resolution = tf <= 1 ? '1' : tf <= 5 ? '5' : tf <= 15 ? '15' : '60';
      const to = Math.floor(Date.now() / 1000);
      const from = to - n * tf * 60;
      const finnhubUrl = 'https://finnhub.io/api/v1/stock/candle'
        + '?symbol=' + symbol + '&resolution=' + resolution 
        + '&from=' + from + '&to=' + to + '&token=' + CFG.finnhubKey;
      
      const proxyUrl = 'https://api.allorigins.win/raw?url=' + encodeURIComponent(finnhubUrl);
      const r = await fetch(proxyUrl);
      const j = await r.json();
      
      if (j.s !== 'ok') {
        throw new Error('finnhub error');
      }
      
      bars = j.t.map(function(t, i) {
        return {
          t: t * 1000,
          o: j.o[i],
          h: j.h[i],
          l: j.l[i],
          c: j.c[i],
          v: j.v[i]
        };
      });
      
      source = 'Finnhub';
    } catch (e) {
      console.warn('Finnhub failed:', e.message);
    }
  }

  if (!bars || !bars.length) {
    if (cached) {
      return { bars: cached.bars, source: cached.source, stale: true };
    }
    throw new Error('Geen data voor ' + symbol);
  }

  mem.set(key, { at: Date.now(), bars: bars, source: source, stale: false });
  return { bars: bars, source: source, stale: false };
}

export function resample(bars, tfMin, anchorFn) {
  const out = [];
  const step = tfMin * 60000;
  let cur = null;
  let bucket = -Infinity;

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const anchor = anchorFn(b.t);
    const k = Math.floor((b.t - anchor) / step);
    const bucketKey = anchor + k * step;

    if (bucketKey !== bucket) {
      if (cur) {
        out.push(cur);
      }
      bucket = bucketKey;
      cur = {
        t: bucketKey,
        o: b.o,
        h: b.h,
        l: b.l,
        c: b.c,
        v: b.v
      };
    } else {
      if (b.h > cur.h) cur.h = b.h;
      if (b.l < cur.l) cur.l = b.l;
      cur.c = b.c;
      cur.v = cur.v + b.v;
    }
  }

  if (cur) {
    out.push(cur);
  }
  return out;
}

export function bySession(bars) {
  const m = new Map();
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const d = etParts(b.t).date;
    if (!m.has(d)) {
      m.set(d, []);
    }
    m.get(d).push(b);
  }
  return m;
}
