export const CFG = {
  worker: 'https://ledgeflow.<jouw-sub>.workers.dev',
  symbols: ['AAPL', 'NVDA', 'TSLA', 'MSFT', 'AMD', 'SPY', 'QQQ'],
  baseTf: 5,
  horizons: [3, 6, 12, 24, 48],      // bars van 5m → 15/30/60/120/240 min
  atrLen: 14, stopATR: 1.0, targetR: 1.5,
  k: 120, minNeff: 40, minLCB: 0.10, confZ: 1.645,
  costBps: 3,                        // spread+slippage round-trip, kalibreer dit!
  riskPct: 0.5, maxConcurrent: 3, dailyStopR: -3,
  profileSessions: 3, binATR: 0.10,
  tfWeights: { 5: 0.20, 15: 0.35, 60: 0.45 },
  pollMs: 20000,
};
