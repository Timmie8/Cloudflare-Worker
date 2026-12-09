export const CFG = {
  // Worker URL is VERPLICHT voor aandelen (Yahoo blokkeert browser-calls)
  worker: '', // <-- VUL HIER JE WORKER URL IN na deploy

  // Finnhub API key (optioneel, gratis van finnhub.io)
  finnhubKey: '',

  // Alleen US aandelen
  symbols: ['AAPL', 'NVDA', 'TSLA', 'MSFT', 'AMD', 'SPY', 'QQQ',
            'GOOGL', 'META', 'AMZN', 'NFLX', 'INTC', 'CRM', 'ORCL'],

  baseTf: 5,
  horizons: [3, 6, 12, 24, 48],
  atrLen: 14, stopATR: 1.0, targetR: 1.5,
  k: 120, minNeff: 40, minLCB: 0.10, confZ: 1.645,
  costBps: 3,
  riskPct: 0.5, maxConcurrent: 3, dailyStopR: -3,
  profileSessions: 3, binATR: 0.10,
  tfWeights: { 5: 0.20, 15: 0.35, 60: 0.45 },
  pollMs: 20000,
};

export const isDemo = () => !CFG.worker;
