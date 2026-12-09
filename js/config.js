export const CFG = {
  // Plak hier je gratis Twelve Data API key
  twelveDataKey: 'f3c9d7165b83421ab2c38d58f98721e3', 
  
  symbols: ['AAPL', 'NVDA', 'TSLA', 'MSFT', 'AMD', 'SPY', 'QQQ', 'BTCUSDT', 'ETHUSDT'],
  baseTf: 5,
  horizons: [3, 6, 12, 24, 48],
  atrLen: 14, stopATR: 1.0, targetR: 1.5,
  k: 120, minNeff: 40, minLCB: 0.10, confZ: 1.645,
  costBps: 3,
  riskPct: 0.5, maxConcurrent: 3, dailyStopR: -3,
  profileSessions: 3, binATR: 0.10,
  tfWeights: { 5: 0.20, 15: 0.35, 60: 0.45 },
  pollMs: 20000, // 20 seconden = 3 calls/min (ruim onder de 800/dag limiet)
};

export const isCrypto = (sym) => sym.endsWith('USDT') || sym.endsWith('BUSD');
