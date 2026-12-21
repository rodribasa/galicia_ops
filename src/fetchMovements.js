const endpoint = 'https://bff-tituconsultas-tico-tituconsultas.bff.bancogalicia.com.ar/bff/movements';
const tradeSides = new Map([['Compra', 'buy'], ['Venta', 'sell']]);

/**
 * Investment trade client used by the holdings CLI.
 * The bearer token comes from the in-memory session Skywalker cookie. The bank request
 * contract is unverified.
 */

/**
 * Parse a decoded {data: {movements: [...]}} response without making requests.
 * Only exact "Compra" and "Venta" operations are included; income and other
 * operation types are skipped. An empty movements array returns an empty array.
 *
 * Output fields map from idOperacion, codigoEspecie, fechaConcertacion, moneda,
 * precio and cantidad. The date is the trade date, not the settlement date.
 * Only the ticker is trimmed. Price and quantity are returned as strings;
 * existing decimal strings retain their precision, while numeric inputs have
 * already been subject to JavaScript number precision before parsing.
 * No sorting, deduplication, currency conversion or instrument classification
 * is performed. Any incomplete purchase/sale rejects the entire response.
 *
 * @param {object} payload Decoded bank response (never logged here).
 * @returns {Array<{operationId: string, ticker: string, date: string,
 *   currency: string, price: string, quantity: string, side: 'buy'|'sell'}>}
 * @throws {Error} If the envelope contains errors or a trade is incomplete.
 */
export function parseMovements(payload) {
  const movements = payload?.data?.movements;
  if (!Array.isArray(movements) || payload.errors?.length || payload.data.errorDetails) {
    throw new Error('Unexpected investment movements response');
  }

  const trades = [];
  for (const movement of movements) {
    const side = tradeSides.get(movement?.descripcionOperacion);
    if (!side) continue;

    const {idOperacion, codigoEspecie, fechaConcertacion, moneda, precio, cantidad} = movement;
    if (![idOperacion, codigoEspecie, fechaConcertacion, moneda].every(value =>
      typeof value === 'string' && value.trim()) ||
      ![precio, cantidad].every(value =>
        (typeof value === 'number' && Number.isFinite(value)) ||
        (typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value)))) {
      throw new Error('Incomplete investment trade');
    }
    trades.push({
      operationId:idOperacion,
      ticker:codigoEspecie.trim(),
      date:fechaConcertacion,
      currency:moneda,
      price:String(precio),
      quantity:String(cantidad),
      side
    });
  }
  return trades;
}

/**
 * Fetch and parse investment purchases/sales for a caller-supplied date range.
 * Sends one GET with account/dates as query parameters and a bearer token in
 * the Authorization header. Rejects redirects and uses a 30-second timeout;
 * there are no retries, pagination, login, token refresh, storage or logging.
 *
 * Dates are checked for YYYY-MM-DD shape and ordering only, not calendar
 * validity. The endpoint's range inclusivity and coverage are unverified.
 *
 * @param {object} session Authenticated session returned by login.
 * @param {object} options
 * @param {string} options.investmentAccount Digits-only investment account.
 * @param {string} [options.initDate] YYYY-MM-DD; defaults to today minus 7 days.
 * @param {string} [options.finalDate] YYYY-MM-DD; defaults to today in Buenos Aires.
 * @returns {Promise<Array<{operationId: string, ticker: string, date: string,
 *   currency: string, price: string, quantity: string, side: 'buy'|'sell'}>>}
 * @throws {Error} For invalid arguments, network/HTTP/JSON or parsing failures.
 */
export async function fetchMovements(session, {investmentAccount, initDate, finalDate}) {
  if (initDate == null || initDate === '' || finalDate == null || finalDate === '') {
    const today = new Intl.DateTimeFormat('sv-SE', {
      timeZone:'America/Argentina/Buenos_Aires'
    }).format(new Date());
    const weekAgo = new Date(`${today}T00:00:00Z`);
    weekAgo.setUTCDate(weekAgo.getUTCDate() - 7);
    if (initDate == null || initDate === '') initDate = weekAgo.toISOString().slice(0, 10);
    if (finalDate == null || finalDate === '') finalDate = today;
  }
  if (!/^\d+$/.test(investmentAccount ?? '') ||
      ![initDate, finalDate].every(date => /^\d{4}-\d{2}-\d{2}$/.test(date)) || initDate > finalDate) {
    throw new Error('Investment movements require an account and a valid date range');
  }

  const cookies = await session.cookies();
  const accessToken = cookies.find(cookie => cookie.key === 'Skywalker')?.value;
  if (!accessToken?.trim()) {
    throw new Error('Investment login session has no Skywalker cookie; movements authentication is unavailable');
  }

  const url = new URL(endpoint);
  url.search = new URLSearchParams({investmentAccount, initDate, finalDate});
  let response;
  try {
    response = await fetch(url, {
      method:'GET',
      redirect:'error',
      headers:{
        Accept:'application/vnd.iman.v1+json, application/json, text/plain, */*',
        Id_channel:'onlinebanking',
        Origin:'https://inversiones.bancogalicia.com.ar',
        Referer:'https://inversiones.bancogalicia.com.ar/',
        Authorization:`Bearer ${accessToken}`
      },
      signal:AbortSignal.timeout(30000)
    });
  } catch {
    throw new Error('Investment movements request failed');
  }
  if (!response.ok) throw new Error(`Investment movements request failed (HTTP ${response.status})`);

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error('Investment movements response is not valid JSON');
  }
  return parseMovements(payload);
}
