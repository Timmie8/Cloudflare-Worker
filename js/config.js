export const CFG = {
  // Worker URL (optioneel, voor Yahoo Finance + Finnhub fallback)
  worker: '',

  // Finnhub API key (gratis van finnhub.io)
  finnhubKey: '',

  // Demo-modus: crypto + Yahoo Finance (geen key nodig)
  demoSymbols: [
    'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT',
    'ADAUSDT', 'DOGEUSDT', 'AVAXUSDT', 'DOTUSDT', 'LINKUSDT',
    'AAPL', 'NVDA', 'TSLA', 'MSFT', 'AMD', 'SPY', 'QQQ'
  ],

  // Productie: alle symbolen
  prodSymbols: ['AAPL', 'NVDA', 'TSLA', 'MSFT', 'AMD', 'SPY', 'QQQ',
                'BTCUSDT', 'ETHUSDT', 'SOLUSDT'],

  baseTf: 5,
  horizons: [3, 6, 12, 24, 48],
  atrLen: 14, stopATR: 1.0, targetR: 1.5,
  k: 120, minNeff: 40, minLCB: 0.10, confZ: 1.645,
  costBps: 3,
  riskPct: 0.5, maxConcurrent: 3, dailyStopR: -3,
  profileSessions: 3, binATR: 0.10,
  tfWeights: { 5: 0.20, 15: 0.35, 60: 0.45 },
  pollMs: 20000,
  demoPollMs: 10000,
};

export const isDemo = () => !CFG.worker;

export const symbols = () => isDemo() ? CFG.demoSymbols : CFG.prodSymbols;

export const allSymbols = () => [...CFG.demoSymbols, ...CFG.prodSymbols]
  .filter((v, i, a) => a.indexOf(v) === i);

// Detecteer of symbool crypto of aandeel is
export const isCrypto = (sym) => /^(BTC|ETH|SOL|BNB|XRP|ADA|DOGE|AVAX|DOT|LINK|MATIC|LTC|ATOM|UNI|SHIB)[A-Z]{0,3}USDT$/i.test(sym)
  || sym.endsWith('USDT') || sym.endsWith('BUSD');

export const isStock = (sym) => /^[A-Z]{1,5}$/.test(sym) && !isCrypto(sym);
