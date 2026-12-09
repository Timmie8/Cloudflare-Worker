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

  // 2. Aandelen: Twelve Data (gratis key, staat browser-aanroepen toe)
  if (!bars && CFG.twelveDataKey && CFG.twelveDataKey !== 'PLAK_HIER_JE_TWELVE_DATA_KEY') {
    try {
      const url = 'https://api.twelvedata.com/time_series?symbol=' + symbol + 
                  '&interval=' + tf + 'min&outputsize=' + Math.min(n, 800) + 
                  '&apikey=' + CFG.twelveDataKey;
      
      const r = await fetch(url);
      const j = await r.json();
      
      if (j.status === 'error') {
        throw new Error(j.message || 'Twelve Data error');
      }
      
      if (j.values && Array.isArray(j.values)) {
        // Twelve Data geeft data van nieuw naar oud. Wij moeten dit omdraaien!
        bars = j.values.map(function(b) {
          return {
            t: Date.parse(b.datetime.replace(' ', 'T') + 'Z'),
            o: +b.open,
            h: +b.high,
            l: +b.low,
            c: +b.close,
            v: +b.volume
          };
        }).reverse(); // <-- CRUCIAAL: Omdraaien naar oud -> nieuw
        source = 'Twelve Data';
      }
    } catch (e) {
      console.warn('Twelve Data failed:', e.message);
    }
  }

  if (!bars || !bars.length) {
    if (cached) {
      return { bars: cached.bars, source: cached.source, stale: true };
    }
    if (!CFG.twelveDataKey || CFG.twelveDataKey === 'PLAK_HIER_JE_TWELVE_DATA_KEY') {
      throw new Error('Vul je gratis Twelve Data key in in js/config.js');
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
