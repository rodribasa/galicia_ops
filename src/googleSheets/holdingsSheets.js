import { fetchPairFx } from '../fetchPairFx.js';

const headers = ['Fecha', 'Ticker', 'Nominales / Cuotapartes', 'Último precio', 'Saldo valorizado',
  'Moneda', 'Grupo', 'Nombre', 'Clase', 'FX', 'PPC', 'Rendimiento Galicia'];
const currencyPrefix = /^(U\$D|U\$S|US\$|USD|ARS|\$)\s*/i;

export function buildHoldingsRows(date, positions, mepFx) {
  const values = [...positions.fima, ...positions.holdings].map(position => {
    const price = position.unitValue ?? position.price ?? '';
    const balance = position.marketValue ?? '';
    const prefix = currencyPrefix.exec(balance)?.[1] ?? currencyPrefix.exec(price)?.[1];
    const currency = prefix ? (/^(ARS|\$)$/i.test(prefix) ? 'ARS' : 'USD') : position.currency ?? '';
    const explicitClass = /\bclase\s+([a-z0-9]+)\s*$/i.exec(position.name)?.[1];
    const ordinaryClass = /\bord(?:inarias|s\.)?\s*"([a-z0-9]+)"/i.exec(position.name)?.[1];
    const shareClass = position.shareClass || (explicitClass ?? ordinaryClass ?? '').toUpperCase();
    const fx = {USD:1, ARS:mepFx}[currency] ?? '';
    return [date, position.ticker ?? '', position.units ?? position.quantity,
      price.replace(currencyPrefix, ''), balance.replace(currencyPrefix, ''),
      currency, position.group, position.name, shareClass, fx,
      (position.ppc ?? '').replace(currencyPrefix, ''), (position.rendimiento ?? '').replace(/^([+-]?)\s*(?:\$|ARS)\s*/, '$1')];
  });
  return {headers, values};
}

export function createHoldingsSheet({spreadsheetId, accessToken, tab = 'Historial'}) {
  if (!spreadsheetId || !accessToken) {
    throw new Error('Set GOOGLE_SHEETS_ACCESS_TOKEN and GOOGLE_SHEETS_ID before exporting');
  }
  const baseUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values`;
  const sheet = tab.replaceAll("'", "''");
  const range = cells => encodeURIComponent(`'${sheet}'!${cells}`);
  const authorization = {Authorization:`Bearer ${accessToken}`};

  return {
    async hasDate(date) {
      const response = await fetch(`${baseUrl}/${range('A2:A')}`, {
        headers:authorization,
        signal:AbortSignal.timeout(30000)
      });
      if (!response.ok) throw new Error(`Google Sheets history check failed (HTTP ${response.status})`);
      const {values = []} = await response.json();
      return values.some(([savedDate]) => savedDate === date);
    },
    async append(date, loadPositions) {
      const mepFx = await fetchPairFx(date, 'USDM_ARS');
      const {values} = buildHoldingsRows(date, await loadPositions(), mepFx);
      const response = await fetch(
        `${baseUrl}/${range('A:L')}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
        {
          method:'POST',
          headers:{...authorization, 'Content-Type':'application/json'},
          body:JSON.stringify({values}),
          signal:AbortSignal.timeout(30000)
        }
      );
      if (!response.ok) throw new Error(`Google Sheets append failed (HTTP ${response.status})`);
    }
  };
}
