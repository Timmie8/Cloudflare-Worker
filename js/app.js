// --- Symbol input ---
const symbolInput = $('symbol');
const datalist = $('symbols');

CFG.symbols.forEach(s => {
  const o = document.createElement('option');
  o.value = s;
  datalist.appendChild(o);
});

let currentSymbol = symbolInput.value || 'AAPL';
symbolInput.value = currentSymbol;

symbolInput.addEventListener('change', () => {
  const sym = symbolInput.value.toUpperCase().trim();
  if (!sym) return;
  if (!/^[A-Z]{1,5}$/.test(sym)) {
    alert('Ongeldig symbool. Gebruik bijv. AAPL, NVDA, TSLA');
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
