export const tradeHeaders = ['year', 'DCA month', 'day', 'ticker', 'portfolio', 'FX',
  'price', 'quantity', 'comisions', 'pxq', 'trade_id'];

export const months = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE',
  'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];

/** Normalize parsed movements only; never accepts or stores raw bank responses. */
export function normalizeTrade(trade) {
  if (typeof trade.operationId !== 'string' || !/^\d+$/.test(trade.operationId) ||
      typeof trade.ticker !== 'string' || !/^[A-Z0-9.-]+$/.test(trade.ticker) ||
      !['ARS', 'USD'].includes(trade.currency) || !['buy', 'sell'].includes(trade.side)) {
    throw new Error('Trade has an invalid operation ID, ticker, currency or side');
  }
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trade.date);
  const isoDate = match ? `${match[3]}-${match[2]}-${match[1]}` : trade.date;
  const date = new Date(`${isoDate}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate) || !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 10) !== isoDate) {
    throw new Error('Trade has an invalid calendar date');
  }
  for (const field of ['price', 'quantity']) {
    const value = trade[field];
    // Sheets uses double precision. Refuse values that cannot retain 15 digits.
    if (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/.test(value) ||
        !Number.isFinite(Number(value)) || Number(value) <= 0 ||
        value.replace('.', '').replace(/^0+/, '').replace(/0+$/, '').length > 15) {
      throw new Error(`Trade ${field} must be positive and fit Sheets numeric precision`);
    }
  }
  return {...trade, isoDate, year:date.getUTCFullYear(), month:months[date.getUTCMonth()],
    day:date.getUTCDate(), price:Number(trade.price),
    quantity:Number(trade.quantity) * (trade.side === 'sell' ? -1 : 1)};
}

export function uniqueTrades(movements, existingRows) {
  const existingIds = new Set(existingRows.map(row => String(row[10] ?? '').trim()).filter(Boolean));
  const seen = new Map();
  const trades = [];
  for (const movement of movements) {
    const trade = normalizeTrade(movement);
    if (existingIds.has(trade.operationId)) continue;
    const previous = seen.get(trade.operationId);
    if (previous) {
      if (JSON.stringify(previous) !== JSON.stringify(trade)) {
        throw new Error('Conflicting movements share an operation ID; no trades were written');
      }
      continue;
    }
    seen.set(trade.operationId, trade);
    trades.push(trade);
  }
  const key = (year, month, day, ticker, quantity, currency) =>
    JSON.stringify([Number(year), month, Number(day), ticker, Number(quantity), currency]);
  const legacyCounts = new Map();
  for (const row of existingRows) {
    if (String(row[10] ?? '').trim() || !row[3] || !(Number(row[5]) > 0)) continue;
    const fingerprint = key(row[0], row[1], row[2], row[3], row[7], Number(row[5]) === 1 ? 'USD' : 'ARS');
    legacyCounts.set(fingerprint, (legacyCounts.get(fingerprint) ?? 0) + 1);
  }
  const candidates = new Map();
  for (const trade of trades) {
    const fingerprint = key(trade.year, trade.month, trade.day, trade.ticker, trade.quantity, trade.currency);
    candidates.set(fingerprint, (candidates.get(fingerprint) ?? 0) + 1);
  }
  return trades.filter(trade => {
    const fingerprint = key(trade.year, trade.month, trade.day, trade.ticker, trade.quantity, trade.currency);
    const count = legacyCounts.get(fingerprint) ?? 0;
    if (count && candidates.get(fingerprint) > count) {
      throw new Error('Ambiguous manual trade matches; reconcile trade_id before importing');
    }
    return count === 0;
  });
}
