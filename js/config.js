export const CFG = {
  // Plak hier je gratis Finnhub API key (van finnhub.io)
  finnhubKey: 'd5h3vm9r01qll3dlm2sgd5h3vm9r01qll3dlm2t0', 
  
  symbols: ['AAPL', 'NVDA', 'TSLA', 'MSFT', 'AMD', 'SPY', 'QQQ', 'BTCUSDT', 'ETHUSDT'],
  baseTf: 5,
  horizons: [3, 6, 12, 24, 48],
  atrLen: 14, stopATR: 1.0, targetR: 1.5,
  k: 120, minNeff: 40, minLCB: 0.10, confZ: 1.645,
  costBps: 3,
  riskPct: 0.5, maxConcurrent: 3, dailyStopR: -3,
  profileSessions: 3, binATR: 0.10,
  tfWeights: { 5: 0.20, 15: 0.35, 60: 0.45 },
  // 20 seconden = 3 calls per minuut. Ruim onder de 60/min limiet van Finnhub gratis tier.
  pollMs: 20000, 
};

export const isCrypto = (sym) => sym.endsWith('USDT') || sym.endsWith('BUSD');
