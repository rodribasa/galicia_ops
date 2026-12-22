/**
 * Read the credit card overview from Banco Galicia.
 * - Read the card brand and masked card reference.
 * - Read statement due dates and closing dates.
 * - Read reported statement totals in ARS and USD.
 *
 * Use only selected fields. Do not return full card/account numbers or owner names.
 * The query uses Skywalker from the existing local session. It does not print responses.
 */

const endpoint = 'https://bff-cards-overview-pota-cards.bff.bancogalicia.com.ar/bff/overview/cards';

/**
 * @typedef {object} SettlementDates
 * @property {string|null} previous Source date one period before current.
 * @property {string|null} current Source current date. Keep it separate from previous and next.
 * @property {string|null} next Source next date, confirmed against the next-date screen labels.
 */

/**
 * @typedef {object} CardStatementTotals
 * @property {string|null} ARS Source total in pesos. Null means not supplied, not zero.
 * @property {string|null} USD Source total in dollars. Null means not supplied, not zero.
 */

/**
 * @typedef {object} CreditCardOverview
 * @property {string} lastFour Last four digits only. This is not a guaranteed unique card ID.
 * @property {string|null} brand Source card brand. Null if no string was supplied.
 * @property {SettlementDates} closingDates Statement closing dates in YYYY-MM-DD format.
 * @property {SettlementDates} statementDueDates Statement payment dates, not the plastic card expiry date.
 * @property {CardStatementTotals} totalPayment Reported totals. Their cycle association remains unconfirmed.
 */

/**
 * Read previous, current, and next dates without changing their period labels.
 * @param {object|null|undefined} dates Source closing-date or due-date object.
 * @returns {SettlementDates} Calendar dates as strings. Missing or null values remain null.
 * @throws {Error} If a supplied date is not a valid YYYY-MM-DD calendar date.
 */


function parseDates(dates) {
  const result = {};
  for (const period of ['previous', 'current', 'next']) {
    const value = dates?.[period] ?? null;
    // Require the complete YYYY-MM-DD format. Reject values that normalize to another date.
    if (value !== null && (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
        !Number.isFinite(Date.parse(`${value}T00:00:00Z`)) ||
        new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value)) {
      throw new Error('Invalid credit card settlement date');
    }
    result[period] = value;
  }
  return result;
}

/**
 * Read only the ARS and USD entries from settlement_total_payment.
 *
 * Keep decimal strings unchanged. Convert finite numeric inputs with String.
 * Do not substitute minimum payments or accumulated consumption.
 * Ignore currencies other than ARS/USD. Missing amounts remain null, including missing currencies.
 *
 * @param {object[]|null|undefined} payments Source currency/amount entries.
 * @returns {CardStatementTotals} Selected totals as strings or null. Preserve supplied zero values.
 * @throws {Error} If entries are not an array, an amount is invalid, or a currency has duplicate non-null amounts.
 */
function parseTotalPayment(payments) {
  const result = {ARS:null, USD:null};
  if (payments == null) return result;
  if (!Array.isArray(payments)) throw new Error('Unexpected credit card total payment');
  for (const payment of payments) {
    if (!['ARS', 'USD'].includes(payment?.currency)) continue;
    const amount = payment.amount;
    if (amount == null) continue;
    // Accept a finite number or a decimal string with an optional minus sign.
    // Group separators and other trailing characters do not match.
    if (!((typeof amount === 'number' && Number.isFinite(amount)) ||
        (typeof amount === 'string' && /^-?\d+(?:\.\d+)?$/.test(amount)))) {
      throw new Error('Invalid credit card total payment amount');
    }
    if (result[payment.currency] !== null) throw new Error(
      'Duplicate credit card total payment currency'
    );
    result[payment.currency] = String(amount);
  }
  return result;
}

/**
 * Extract the selected card fields from an already decoded overview.
 *
 * Read every credit_cards array in data. Preserve the source card order.
 * Keep the source period labels and exclude full card/account numbers and owner names.
 * The last-four reference is for display. Do not treat it as a unique card or cycle ID.
 * Statement totals are not minimum payments or accumulated consumption.
 *
 * @param {object} payload Decoded overview response. Keep it out of logs and source fixtures.
 * @returns {CreditCardOverview[]} Parsed cards. An explicit empty card array gives no cards.
 * @throws {Error} If the response, a card reference, dates, or statement totals are invalid.
 */
export function parseCreditCards(payload) {
  if (!Array.isArray(payload?.data) || payload.errors?.length ||
      !payload.data.every(group => Array.isArray(group?.credit_cards))) {
    throw new Error('Unexpected credit cards overview response');
  }
  return payload.data.flatMap(group => group.credit_cards.map(card => {
    const lastFour = String(card?.last_digits ?? '');
    // Require exactly four digits. Do not use the full card number as a fallback.
    if (!/^\d{4}$/.test(lastFour)) throw new Error('Missing credit card last-four reference');
    return {
      lastFour,
      brand:typeof card.brand === 'string' ? card.brand : null,
      closingDates:parseDates(card.settlement_closing_dates),
      statementDueDates:parseDates(card.settlement_due_dates),
      totalPayment:parseTotalPayment(card.settlement_total_payment)
    };
  }));
}

/**
 * Read GET /bff/overview/cards with the existing Skywalker token.
 *
 * Send only the bearer token to the fixed cards endpoint, not the session cookies.
 * Use the observed cards Origin, Referer, and channel headers.
 * Reject redirects. Stop after 30 seconds. Do not retry or renew the token.
 * Accept JSON and application subtypes ending in +json, then parse the body.
 * Request authentication and full card coverage are not guaranteed by the source capture alone.
 *
 * @param {import('./login.js').BankSession} session Local session with cookie access.
 * @returns {Promise<CreditCardOverview[]>} Selected overview fields. No response data is printed.
 * @throws {Error} If Skywalker is absent, the request fails, or response parsing fails.
 */
export async function fetchCreditCards(session) {
  const cookies = await session.cookies();
  const accessToken = cookies.find(cookie => cookie.key === 'Skywalker')?.value;
  if (!accessToken?.trim()) {
    throw new Error(
      'Login session has no Skywalker cookie; credit cards authentication is unavailable'
    );
  }
  let response;
  try {
    response = await fetch(endpoint, {
      method:'GET',
      redirect:'error',
      headers:{
        Accept:'application/vnd.iman.v1+json, application/json, text/plain, */*',
        Authorization:`Bearer ${accessToken}`,
        Id_channel:'onlinebanking',
        Origin:'https://tarjetas.bancogalicia.com.ar',
        Referer:'https://tarjetas.bancogalicia.com.ar/'
      },
      signal:AbortSignal.timeout(30000)
    });
  } catch {
    throw new Error('Credit cards overview request failed');
  }
  if (!response.ok) throw new Error(
    `Credit cards overview request failed (HTTP ${response.status})`
  );
  const contentType = response.headers.get('content-type') ?? '';

  // Accept application/json and application subtypes ending in +json, such as
  // application/vnd.iman.v1+json. After the media type, require either the end
  // of the header or a semicolon introducing parameters (e.g. charset=utf-8).
  // The i flag ignores letter case; this checks the header, not the JSON body.
  if (!/^application\/(?:json|[a-z0-9!#$&^_.+-]+\+json)(?:\s*;|$)/i.test(contentType)) {
    // Identify text/html, optionally followed by parameters, for the error message.
    const kind = /^text\/html(?:\s*;|$)/i.test(contentType) ? 'HTML' :
      // Otherwise identify text/plain using the same media-type boundary check.
      /^text\/plain(?:\s*;|$)/i.test(contentType) ? 'plain text' :
        contentType ? 'unsupported content type' : 'missing content type';
    throw new Error(`Credit cards overview response is not JSON (HTTP ${response.status}; ${kind})`);
  }
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error('Credit cards overview response is not valid JSON');
  }
  return parseCreditCards(payload);
}
