/**
 * Read investment purchases and sales for a requested date range.
 * - Send GET /bff/movements with the session's Skywalker bearer token.
 * - Keep only the source Compra and Venta operations.
 * - Return parsed trades without printing or saving bank data.
 *
 * This endpoint is separate from session.query. Complete history coverage is not confirmed.
 */
const endpoint =
  'https://bff-tituconsultas-tico-tituconsultas.bff.bancogalicia.com.ar/bff/movements';
const tradeSides = new Map([['Compra', 'buy'], ['Venta', 'sell']]);

/**
 * @typedef {object} InvestmentTrade
 * @property {string} operationId Source idOperacion. No uniqueness check is performed here.
 * @property {string} ticker Source codigoEspecie with spaces removed at each end.
 * @property {string} date Source fechaConcertacion. This is not the settlement date.
 * @property {string} currency Source currency label.
 * @property {string} price Source price as a decimal string.
 * @property {string} quantity Source quantity as a decimal string.
 * @property {'buy'|'sell'} side Compra maps to buy. Venta maps to sell.
 */


/**
 * Parse purchases and sales from an already decoded response.
 *
 * Require data.movements to be an array without reported response errors.
 * Ignore operation types other than the exact labels Compra and Venta.
 * Retain input order. Do not sort, deduplicate, merge, or classify the instruments.
 * Only the ticker is trimmed. Dates and currency labels keep their source values.
 * Keep existing decimal strings unchanged. Convert numeric amounts with String.
 * Numeric inputs already have JavaScript number precision before this function runs.
 *
 * @param {object} payload Decoded movements response. Do not print or persist it.
 * @returns {InvestmentTrade[]} Parsed trades. An empty source array gives an empty result.
 * @throws {Error} If the response contains errors or a selected trade has incomplete fields.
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
      // Accept finite numbers or full decimal strings, with an optional minus sign.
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
 * Query one investment account for purchases and sales.
 *
 * Read the Skywalker token from the local session. Do not request a new token.
 * Send account and dates as query parameters. Send the token only in the bearer header.
 * Reject redirects and stop after 30 seconds. Do not retry or request extra pages.
 *
 * Each missing, null, or empty date gets its own default.
 * Use today's Buenos Aires date for finalDate and today minus seven days for initDate.
 * An explicit finalDate does not change the default initDate.
 * Check explicit dates for YYYY-MM-DD format and order, not calendar validity.
 * Date inclusivity and complete history coverage are not confirmed.
 *
 * @param {import('./login.js').BankSession} session Open session with the Skywalker cookie.
 * @param {object} options Requested account and dates.
 * @param {string} options.investmentAccount Investment account containing digits only.
 * @param {string} [options.initDate] Start date. Default: today minus seven days in Buenos Aires.
 * @param {string} [options.finalDate] End date. Default: today in Buenos Aires.
 * @returns {Promise<InvestmentTrade[]>} Parsed trades. No response data is printed.
 * @throws {Error} If arguments or authentication are missing, or the HTTP/JSON/parser step fails.
 */
export async function fetchMovements(session, {
  investmentAccount,
  initDate,
  finalDate
}) {
  if (initDate == null || initDate === '' || finalDate == null || finalDate === '') {
    const today = new Intl.DateTimeFormat('sv-SE', {
      timeZone:'America/Argentina/Buenos_Aires'
    }).format(new Date());
    const weekAgo = new Date(`${today}T00:00:00Z`);
    weekAgo.setUTCDate(weekAgo.getUTCDate() - 7);
    if (initDate == null || initDate === '') initDate = weekAgo.toISOString().slice(0, 10);
    if (finalDate == null || finalDate === '') finalDate = today;
  }
  // Require only account digits and full YYYY-MM-DD dates. Compare date order as ISO text.
  if (!/^\d+$/.test(investmentAccount ?? '') ||
      ![initDate, finalDate].every(date => /^\d{4}-\d{2}-\d{2}$/.test(date)) || initDate > finalDate) {
    throw new Error('Investment movements require an account and a valid date range');
  }

  const cookies = await session.cookies();
  const accessToken = cookies.find(cookie => cookie.key === 'Skywalker')?.value;
  if (!accessToken?.trim()) {
    throw new Error(
      'Investment login session has no Skywalker cookie; movements authentication is unavailable'
    );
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
