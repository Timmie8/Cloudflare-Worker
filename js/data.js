import { CFG, isCrypto } from './config.js';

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
  if (n === undefined) n = 1000;

  const key = symbol + ':' + tf;
  const cached = mem.get(key);

  if (cached && Date.now() - cached.at < CFG.pollMs) {
    return { bars: cached.bars, source: cached.source, stale: false };
  }

  let bars = null;
  let source = null;

  // 1. Crypto: Direct naar Binance (werkt altijd, geen key, CORS OK)
  if (isCrypto(symbol)) {
    try {
      const url = 'https://api.binance.com/api/v3/klines?symbol=' + symbol + '&interval=' + tf + 'm&limit=' + Math.min(n, 1000);
      const r = await fetch(url);
      const j = await r.json();
      if (Array.isArray(j)) {
        bars = j.map(function(k) {
          return { t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] };
        });
        source = 'Binance';
      }
    } catch (e) {
      console.warn('Binance failed:', e.message);
    }
  }

  // 2. Aandelen: Finnhub (gratis key, CORS OK)
  if (!bars && CFG.finnhubKey && CFG.finnhubKey !== 'PLAK_HIER_JE_FINNHUB_KEY') {
    try {
      // Finnhub resolution: 1, 5, 15, 30, 60, D, W, M
      let resolution = '5';
      if (tf === 1) resolution = '1';
      else if (tf === 15) resolution = '15';
      else if (tf === 30) resolution = '30';
      else if (tf === 60) resolution = '60';
      else if (tf >= 1440) resolution = 'D';

      const to = Math.floor(Date.now() / 1000);
      const from = to - (n * tf * 60);

      const url = 'https://finnhub.io/api/v1/stock/candle?symbol=' + symbol + 
                  '&resolution=' + resolution + 
                  '&from=' + from + 
                  '&to=' + to + 
                  '&token=' + CFG.finnhubKey;
      
      const r = await fetch(url);
      const j = await r.json();
      
      if (j.s === 'no_data' || j.s === 'error') {
        throw new Error('Finnhub: ' + (j.s === 'no_data' ? 'Geen data in dit tijdsbestek' : 'Ongeldige key of symbool'));
      }
      
      if (j.s === 'ok' && j.t && j.t.length > 0) {
        bars = j.t.map(function(t, i) {
          return {
            t: t * 1000, // Finnhub geeft seconden, wij hebben milliseconden nodig
            o: j.o[i],
            h: j.h[i],
            l: j.l[i],
            c: j.c[i],
            v: j.v[i]
          };
        });
        source = 'Finnhub';
      }
    } catch (e) {
      console.warn('Finnhub failed:', e.message);
    }
  }

  if (!bars || !bars.length) {
    if (cached) {
      return { bars: cached.bars, source: cached.source, stale: true };
    }
    if (!CFG.finnhubKey || CFG.finnhubKey === 'PLAK_HIER_JE_FINNHUB_KEY') {
      throw new Error('Vul je gratis Finnhub API key in in js/config.js');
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
      if (cur) out.push(cur);
      bucket = bucketKey;
      cur = { t: bucketKey, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v };
    } else {
      if (b.h > cur.h) cur.h = b.h;
      if (b.l < cur.l) cur.l = b.l;
      cur.c = b.c;
      cur.v = cur.v + b.v;
    }
  }
  if (cur) out.push(cur);
  return out;
}

export function bySession(bars) {
  const m = new Map();
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const d = etParts(b.t).date;
    if (!m.has(d)) m.set(d, []);
    m.get(d).push(b);
  }
  return m;
}
