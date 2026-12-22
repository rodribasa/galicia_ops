/**
 * Read the next loan installment date from Banco Galicia.
 * Return the loan group, due date, and selected installment and balance details.
 * Do not return loan identifiers or accounts. Import does not start requests. Call this module from run-loan.js.
 */
const endpoint =
  'https://bff-posventa-prestamos-hbtp-tenenciapresta.bff.bancogalicia.com.ar/bff/loans/actives';

/**
 * @typedef {object} Loan
 * @property {string} group Loan type reported by the bank, used in the task title.
 * @property {string} nextDueDate Next installment due date in YYYY-MM-DD format.
 * @property {string|null} installmentNumber Next installment number, not the loan identifier.
 * @property {string|null} totalAmountFormated Reported formatted installment amount.
 * @property {string|null} totalAmountSpecie Installment amount in the reported unit.
 * @property {string|null} currencyEspecieQuotationDescription Unit label for that amount.
 * @property {string|null} tna Reported nominal annual rate, expressed as a percentage.
 * @property {string|null} remainingAmountFormated Reported formatted outstanding balance.
 * @property {string|null} remainingAmount Reported numeric outstanding balance.
 */

/**
 * Read an optional decimal without adding rounding or currency conversion.
 * @param {unknown} value Source decimal string or finite number.
 * @returns {string|null} Decimal text, or null when absent.
 * @throws {Error} If a supplied value is not a nonnegative decimal.
 */
function decimal(value) {
  if (value == null) return null;
  // Accept nonnegative decimal strings without grouping separators or exponent notation.
  if ((typeof value === 'number' && Number.isFinite(value) && value >= 0) ||
      (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value))) return String(value);
  throw new Error('Invalid loan detail amount');
}

/**
 * Read an optional single-line display label without changing its formatting.
 * @param {unknown} value Source formatted amount or unit label.
 * @returns {string|null} Source text, or null when absent.
 * @throws {Error} If supplied text is empty, multiline, or too long.
 */
function displayText(value) {
  if (value == null) return null;
  if (typeof value !== 'string' || !value.trim() || value.length > 200 || /[\r\n]/.test(value)) {
    throw new Error('Invalid loan detail text');
  }
  return value;
}

/**
 * Select exactly one loan and validate its next installment date.
 * Require one active loan. Do not infer amounts from conflicting source fields.
 * @param {object} payload Decoded active-loans response. Do not print or persist it.
 * @returns {Loan} Selected loan details.
 * @throws {Error} If the response, loan count, or date is invalid.
 */
export function parseLoan(payload) {
  if (!Array.isArray(payload?.data) ||
      (payload.errors !== undefined &&
        (!Array.isArray(payload.errors) || payload.errors.length))) {
    throw new Error('Unexpected active loans response');
  }
  const loans = payload.data;
  if (loans.length !== 1) {
    throw new Error('Expected exactly one active loan; no tasks were written');
  }
  const group = loans[0]?.group;
  // Accept a short, single-line bank label. Do not substitute an account or loan number.
  if (typeof group !== 'string' || !group.trim() || group.length > 100 || /[\r\n]/.test(group)) {
    throw new Error('Missing or invalid loan group');
  }
  const source = loans[0]?.nextInstallment?.dueDate;
  // Require a complete DD/MM/YYYY date. Capture day, month, and year separately.
  const match = typeof source === 'string' && /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(source);
  if (!match) throw new Error('Missing or invalid next loan due date');
  const nextDueDate = `${match[3]}-${match[2]}-${match[1]}`;
  const timestamp = Date.parse(`${nextDueDate}T00:00:00Z`);
  if (!Number.isFinite(timestamp) ||
      new Date(timestamp).toISOString().slice(0, 10) !== nextDueDate) {
    throw new Error('Invalid next loan calendar date');
  }
  const loan = loans[0];
  const installment = loan.nextInstallment;
  const installmentNumber = decimal(installment.number);
  if (installmentNumber !== null && !/^\d+$/.test(installmentNumber)) {
    throw new Error('Invalid loan installment number');
  }
  return {
    group:group.trim(), nextDueDate, installmentNumber,
    totalAmountFormated:displayText(installment.totalAmountFormated),
    totalAmountSpecie:decimal(installment.totalAmountSpecie),
    currencyEspecieQuotationDescription:displayText(installment.currencyEspecieQuotationDescription),
    tna:decimal(loan.tna),
    remainingAmountFormated:displayText(loan.remainingAmountFormated),
    remainingAmount:decimal(loan.remainingAmount)
  };
}

/**
 * Query the fixed HTTPS active-loans endpoint with the session Skywalker token.
 * Use the observed Online Banking origin and channel. Do not copy browser cookies.
 * Reject redirects and stop after 30 seconds. Do not retry or print response bodies.
 * The captured request does not establish that bearer authentication alone will work.
 * @param {import('./login.js').BankSession} session Existing in-memory bank session.
 * @returns {Promise<Loan>} Selected installment and balance details.
 * @throws {Error} If authentication, the request, or response validation fails.
 */
export async function fetchLoan(session) {
  const cookies = await session.cookies();
  const token = cookies.find(cookie => cookie.key === 'Skywalker')?.value;
  if (!token?.trim()) throw new Error('Login session has no Skywalker cookie for loan query');
  let response;
  try {
    response = await fetch(endpoint, {
      method:'GET', redirect:'error',
      headers:{
        Accept:'application/vnd.iman.v1+json, application/json, text/plain, */*',
        Authorization:`Bearer ${token}`, Id_channel:'onlinebanking',
        Origin:'https://onlinebanking.bancogalicia.com.ar',
        Referer:'https://onlinebanking.bancogalicia.com.ar/'
      },
      signal:AbortSignal.timeout(30000)
    });
  } catch {
    throw new Error('Loan query failed');
  }
  if (!response.ok) throw new Error(`Loan query failed (HTTP ${response.status})`);
  // Accept standard JSON and vendor application types ending in +json.
  // A semicolon can introduce charset parameters after the media type.
  if (!/^application\/(?:json|[a-z0-9!#$&^_.+-]+\+json)(?:\s*;|$)/i.test(
    response.headers.get('content-type') ?? ''
  )) throw new Error('Loan response is not JSON');
  let payload;
  try { payload = await response.json(); } catch {
    throw new Error('Loan response is not valid JSON');
  }
  return parseLoan(payload);
}
