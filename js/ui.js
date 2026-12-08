import { CFG } from './config.js';
const LC = window.LightweightCharts;

export function mountChart(el) {
  const chart = LC.createChart(el, {
    layout: { background: { color: '#0d1117' }, textColor: '#c9d1d9' },
    grid: {
      vertLines: { color: '#161b22' },
      horzLines: { color: '#161b22' }
    },
    rightPriceScale: { borderColor: '#30363d' },
    timeScale: {
      timeVisible: true, secondsVisible: false, borderColor: '#30363d'
    },
    crosshair: { mode: LC.CrosshairMode.Normal },
  });
  const candles = chart.addSeries(LC.CandlestickSeries, {
    upColor: '#26a69a', downColor: '#ef5350',
    borderVisible: false,
    wickUpColor: '#26a69a', wickDownColor: '#ef5350'
  });
  const vol = chart.addSeries(LC.HistogramSeries, {
    priceScaleId: 'vol', priceFormat: { type: 'volume' }
  });
  chart.priceScale('vol').applyOptions({
    scaleMargins: { top: 0.82, bottom: 0 }
  });
  return { chart, candles, vol, markers: null, lines: [] };
}

export function render(v, bars, sig, ctx) {
  v.candles.setData(bars.map(b => ({
    time: b.t / 1000, open: b.o, high: b.h, low: b.l, close: b.c
  })));
  v.vol.setData(bars.map(b => ({
    time: b.t / 1000, value: b.v,
    color: b.c >= b.o ? '#26a69a55' : '#ef535055'
  })));

  v.lines.forEach(l => { try { v.candles.removePriceLine(l); } catch {} });
  v.lines = [];
  for (const L of (ctx.ledges || [])) {
    const confirmed = L.touches >= 2;
    [L.lo, L.hi].forEach(p => v.lines.push(v.candles.createPriceLine({
      price: p,
      color: confirmed ? '#f0b72f' : '#6e7681',
      lineWidth: confirmed ? 2 : 1,
      lineStyle: confirmed ? LC.LineStyle.Solid : LC.LineStyle.Dashed,
      axisLabelVisible: false,
      title: confirmed ? 'ledge' : 'dev'
    })));
  }
  for (const g of (ctx.gaps || [])) v.lines.push(v.candles.createPriceLine({
    price: (g.lo + g.hi) / 2, color: '#58a6ff44', lineWidth: 1,
    lineStyle: LC.LineStyle.Dotted, title: 'LVN'
  }));

  if (sig && sig.state !== 'NONE') {
    const conf = sig.state === 'CONFIRMED';
    if (!v.markers) v.markers = LC.createSeriesMarkers
      ? LC.createSeriesMarkers(v.candles, [])
      : v.candles.setMarkers?.([]);
    const markers = [{
      time: sig.t / 1000,
      position: sig.dir > 0 ? 'belowBar' : 'aboveBar',
      color: conf ? '#26a69a' : '#8b949e',
      shape: sig.dir > 0 ? 'arrowUp' : 'arrowDown',
      text: `${sig.state} ${sig.fused} · ${sig.timeStopBars * CFG.baseTf}m`
    }];
    if (v.candles.setMarkers) v.candles.setMarkers(markers);
    else if (v.markers?.setMarkers) v.markers.setMarkers(markers);

    if (conf) [sig.stop, sig.target].forEach((p, k) =>
      v.lines.push(v.candles.createPriceLine({
        price: p,
        color: k ? '#26a69a' : '#ef5350',
        lineWidth: 1, lineStyle: LC.LineStyle.Solid,
        title: k ? 'T +1.5R' : 'S −1R'
      })));
  } else {
    if (v.candles.setMarkers) v.candles.setMarkers([]);
    else if (v.markers?.setMarkers) v.markers.setMarkers([]);
  }
}

export function drawOC(canvas, oc) {
  if (!oc?.length) return;
  const g = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  g.clearRect(0, 0, W, H);
  const vals = oc.flatMap(o => [o.mean, o.lcb]);
  const hi = Math.max(...vals, 0.3);
  const lo = Math.min(...vals, -0.2);
  const X = i => 34 + i * (W - 46) / (oc.length - 1);
  const Y = v => H - 20 - (v - lo) / (hi - lo) * (H - 34);

  g.strokeStyle = '#30363d'; g.beginPath();
  g.moveTo(30, Y(0)); g.lineTo(W - 8, Y(0)); g.stroke();
  g.fillStyle = '#8b949e'; g.font = '10px system-ui';
  g.fillText('0R', 6, Y(0) + 3);

  [['mean', '#58a6ff'], ['lcb', '#26a69a']].forEach(([key, col]) => {
    g.strokeStyle = col;
    g.lineWidth = key === 'lcb' ? 2 : 1;
    g.setLineDash(key === 'mean' ? [4, 3] : []);
    g.beginPath();
    oc.forEach((o, i) =>
      i ? g.lineTo(X(i), Y(o[key])) : g.moveTo(X(i), Y(o[key]))
    );
    g.stroke();
  });
  g.setLineDash([]);
  const bi = oc.reduce((a, o, i) => o.lcb > oc[a].lcb ? i : a, 0);
  g.fillStyle = '#26a69a';
  g.beginPath();
  g.arc(X(bi), Y(oc[bi].lcb), 4, 0, 7);
  g.fill();
  g.fillStyle = '#8b949e';
  oc.forEach((o, i) => g.fillText(o.minutes + 'm', X(i) - 9, H - 6));
}
