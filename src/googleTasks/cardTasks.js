/**
 * Update card reminders in the configured Google Tasks list.
 *
 * Find pending tasks by title. Ignore letter case and spaces at each end.
 * Do not use dates, card references, notes, or cycles to find a task.
 * Do not change completed or deleted tasks. Stop if more than one pending task has the same title.
 *
 * This module can create and update tasks. It does not print card data or credentials.
 * Call syncCardTasks from run-cards.js. Import does not start a request.
 */

/**
 * @typedef {object} CardTaskSource
 * @property {string} brand Card brand. Supported values are VISA, MASTER, and MASTERCARD.
 * @property {string} lastFour The last four card digits. Do not supply a full card number.
 * @property {{next: string|null}} closingDates Next closing date in YYYY-MM-DD format.
 * @property {{next: string|null}} statementDueDates Next statement due date in YYYY-MM-DD format.
 * @property {{ARS?: string|null, USD?: string|null}} [totalPayment] Reported totals. Keep decimal strings unchanged.
 */

/**
 * @typedef {object} DesiredCardTask
 * @property {string} title Required task title.
 * @property {string} due Calendar date as an RFC3339 string at midnight UTC.
 * @property {string} block Text between the Galicia Ops notes markers.
 */

/**
 * @typedef {object} CardTaskSummary
 * @property {number} created Number of tasks created.
 * @property {number} updated Number of tasks updated.
 * @property {number} unchanged Number of matching tasks with no changes.
 */
import { syncPendingTasks } from './taskSync.js';

const startMarker = '[Galicia Ops]';
const endMarker = '[/Galicia Ops]';

/**
 * Check the date format and calendar value.
 * Reject dates that JavaScript changes to another date, such as February 30.
 * @param {unknown} value Expected date in YYYY-MM-DD format.
 * @returns {boolean} True if the value is a valid calendar date.
 */
function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

/**
 * Prepare two task descriptions for each card. Do not send requests.
 *
 * Use statementDueDates.next for the payment task. Use closingDates.next for the closing task.
 * Use the reported ARS and USD amounts. Do not round them.
 * Show a missing amount as "No informado". Do not assume that it is zero.
 * Do not assign the reported amounts to a cycle that the bank has not confirmed.
 * Use midnight UTC to send a calendar date. This value does not set a reminder time.
 *
 * Accept only one card for each brand. Two cards of one brand would have the same task titles.
 *
 * @param {CardTaskSource[]} cards Card data from fetchCreditCards. Do not supply a raw bank response.
 * @returns {DesiredCardTask[]} Task descriptions. The block field is not a Google Tasks API field.
 * @throws {Error} If a brand, card reference, or date is invalid.
 * @throws {Error} If two cards would have the same task titles.
 */
export function buildCardTasks(cards) {
  if (!Array.isArray(cards)) throw new Error(
    'Expected parsed credit cards for Tasks synchronization.'
  );
  const seen = new Set();
  return cards.flatMap(card => {
    const sourceBrand = card.brand?.trim().toUpperCase();
    const brand = {VISA:'VISA', MASTER:'MASTER', MASTERCARD:'MASTER'}[sourceBrand];
    const displayBrand = {VISA:'Visa', MASTER:'Mastercard'}[brand];
    if (!brand || !/^\d{4}$/.test(card.lastFour ?? '')) {
      throw new Error(
        'Card Tasks synchronization requires a supported brand and last-four reference.'
      );
    }
    if (seen.has(brand)) throw new Error(
      'Ambiguous card task titles; multiple cards have the same brand. No tasks were written.'
    );
    seen.add(brand);
    const closingDate = card.closingDates?.next;
    const due = card.statementDueDates?.next;
    if (!validDate(closingDate) || !validDate(due)) {
      throw new Error('Missing or invalid next card closing/due dates; no tasks were written.');
    }
    const money = (value, prefix) => value == null ? 'No informado' : `${prefix} ${value}`;
    const details =
      `Monto en ARS ${money(card.totalPayment?.ARS, '$')}\nMonto en USD ${money(
        card.totalPayment?.USD, 'US$'
      )}`;
    return [
      {title:`Vencimiento GGAL TC ${displayBrand}`, date:due, details},
      {title:`Cierra TC GGAL ${displayBrand}`, date:closingDate,
        details:`Tarjeta: ${displayBrand} •••• ${card.lastFour}`}
    ].map(task => ({title:task.title, due:`${task.date}T00:00:00.000Z`,
      block:`${startMarker}\n${task.details}\n${endMarker}`}));
  });
}

/**
 * Create missing pending tasks and update existing pending tasks by title.
 *
 * First, prepare all required task descriptions.
 * Then, get an access token and find exactly one list with the configured title.
 * Read all pending task pages. Prepare all changes before the first write.
 *
 * For each title, select the one matching pending task.
 * If two pending tasks have that title, stop before any write.
 * If one task matches, compare its title, notes, and calendar date.
 * Update the matching task if its values changed. If no task matches, create one.
 * Write only title, notes, and due. Do not change completion status.
 *
 * A new cycle updates the same pending task.
 * A completed task does not prevent creation of a new pending task with that title.
 * An empty card array gives zero counts and causes no requests.
 *
 * Google Tasks writes are not a transaction. Earlier writes can remain if a later write fails.
 * Run one writer at a time. Concurrent writers can create duplicate tasks.
 * After a failure, run again to read pending tasks before further writes.
 *
 * @param {CardTaskSource[]} cards Card data accepted by buildCardTasks.
 * @param {object} [options] Runtime options.
 * @param {import('./client.js').TasksEnvironment} [options.env=process.env] 
 *  OAuth credentials and target list title.
 * @returns {Promise<CardTaskSummary>} Counts only. Do not return card details, tokens, or task IDs.
 * @throws {Error} If card data, existing notes, or title matches are invalid.
 * @throws {TasksApiError} If configuration, authentication, or an API request fails.
 */
export async function syncCardTasks(cards, {env = process.env} = {}) {
  return syncPendingTasks(buildCardTasks(cards), {env});
}
