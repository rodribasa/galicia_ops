import { fetchOfficialFx } from '../fetchOfficialFx.js';
import { tradeHeaders, uniqueTrades } from './tradeRecords.js';

// INDEX(..., ROW()) keeps appended formulas correct without guessing the row number.
const portfolioFormula = '=IFNA(VLOOKUP(INDEX(E:E,ROW()),asset_portfolio!$B$4:$C,2,FALSE),"PENDING")';
const totalFormula = '=INDEX(H:H,ROW())/INDEX(G:G,ROW())*INDEX(I:I,ROW())+INDEX(J:J,ROW())';

/** Append parsed bank movements to the existing B:L trades layout, without logging data. */
export function createTradesSheet({spreadsheetId, accessToken, tab = 'trades'}) {
  if (!spreadsheetId || !accessToken) {
    throw new Error('Set GOOGLE_TRADES_SHEETS_ID and GOOGLE_SHEETS_ACCESS_TOKEN before exporting trades');
  }
  const range = encodeURIComponent(`'${tab.replaceAll("'", "''")}'!B3:L`);
  const baseUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${range}`;
  const authorization = {Authorization:`Bearer ${accessToken}`};
  return {
    async append(movements) {
      if (!Array.isArray(movements)) throw new Error('Expected parsed movements for trades export');
      const response = await fetch(`${baseUrl}?valueRenderOption=UNFORMATTED_VALUE`, {
        headers:authorization, signal:AbortSignal.timeout(30000)
      });
      if (!response.ok) throw new Error(`Google Sheets trades read failed (HTTP ${response.status})`);
      const {values = []} = await response.json();
      if (JSON.stringify(values[0]) !== JSON.stringify(tradeHeaders)) {
        throw new Error('Unexpected trades headers in B3:L3; no trades were written');
      }
      const trades = uniqueTrades(movements, values.slice(1))
        .sort((a, b) => a.isoDate.localeCompare(b.isoDate) || a.operationId.localeCompare(b.operationId));
      if (!trades.length) return {appended:0, skipped:movements.length};

      // Resolve every quote before writing anything, once per distinct trade date.
      const quotes = new Map();
      for (const trade of trades) {
        if (trade.currency === 'ARS' && !quotes.has(trade.isoDate)) {
          quotes.set(trade.isoDate, await fetchOfficialFx(trade.isoDate));
        }
      }
      const rows = trades.map(trade => {
        const fx = trade.currency === 'USD' ? 1 : quotes.get(trade.isoDate);
        // Estimated equity fees from the existing CEPU/MELI rows, expressed in USD.
        const commission = trade.price * Math.abs(trade.quantity) * (0.0045 + 0.0007) * 1.21 / fx;
        return [trade.year, trade.month, trade.day, trade.ticker,
          portfolioFormula, fx, trade.price, trade.quantity, commission, totalFormula,
          // USER_ENTERED apostrophe stores the operation ID as text, retaining leading zeros.
          `'${trade.operationId}`];
      });
      const saved = await fetch(`${baseUrl}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`, {
        method:'POST', headers:{...authorization, 'Content-Type':'application/json'},
        body:JSON.stringify({majorDimension:'ROWS', values:rows}), signal:AbortSignal.timeout(30000)
      });
      if (!saved.ok) throw new Error(`Google Sheets trades append failed (HTTP ${saved.status})`);
      return {appended:rows.length, skipped:movements.length - rows.length};
    }
  };
}
