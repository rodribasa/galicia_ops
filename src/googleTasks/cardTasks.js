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
import { createTasksSession, TasksApiError } from './client.js';

// These markers identify the text to replace. Keep personal notes outside them.
const endMarker = '[/Galicia Ops]';
const startMarker = '[Galicia Ops]';
// Also accept the old opening marker when replacing notes.
const legacyPrefix = '[Galicia Ops:';

/**
 * Get the calendar date from a date string. Do not compare the time.
 * @param {unknown} value Stored task date.
 * @returns {string|null} First ten characters, or null if the value is not a string.
 */
const dateOnly = value => typeof value === 'string' ? value.slice(0, 10) : null;

/**
 * Convert a title to lowercase and remove spaces at each end.
 * @param {unknown} value Task title.
 * @returns {string} Comparison value. An input that is not a string gives an empty string.
 */
const titleKey = value => typeof value === 'string' ? value.trim().toLowerCase() : '';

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
 * Prepare the complete notes value for a matching pending task.
 *
 * Replace the text between the current markers or the old markers.
 * Keep the text outside those markers.
 * If the notes have no markers, remove the old amount lines.
 * Then add the new block after any personal notes.
 * Stop if an opening marker has no closing marker.
 *
 * @param {string|undefined} existingNotes Stored task notes. Missing notes give an empty string.
 * @param {DesiredCardTask} desired Required task description.
 * @returns {string} Complete value for the Google Tasks notes field.
 * @throws {Error} If a marked block has no closing marker.
 */
function taskNotes(existingNotes, desired) {
  const notes = existingNotes ?? '';
  let start = notes.indexOf(startMarker);
  if (start === -1) start = notes.indexOf(legacyPrefix);
  if (start !== -1) {
    const end = notes.indexOf(endMarker, start);
    if (end === -1) throw new Error('Malformed managed card task notes; no tasks were written.');
    // Keep the text before and after the markers. Replace only the marked block.
    return notes.slice(0, start) + desired.block + notes.slice(end + endMarker.length);
  }
  // Find each line that starts with "Monto en ARS" or "Monto en USD".
  // Remove the full line and its next newline, if present.
  // The m flag makes ^ refer to each line. The g flag removes all matching lines.
  // The \b pattern requires a word boundary after the currency name.
  // Then trim() removes spaces at each end of the remaining personal notes.
  const otherNotes = notes.replace(/^Monto en (?:ARS|USD)\b[^\n]*(?:\n|$)/gm, '').trim();
  // If personal notes remain, put them before the new block. Insert one blank line.
  // If no personal notes remain, use only the new block.
  return otherNotes ? `${otherNotes}\n\n${desired.block}` : desired.block;
}

/**
 * Send one request to the Google Tasks URL that this module supplies.
 *
 * Reject redirects. Stop the request after 30 seconds.
 * Read the JSON response for GET. Ignore the response body after a successful write.
 * Do not retry a write. Google can receive a write before the connection fails.
 *
 * @param {string|URL} url Target list URL or task URL on the Google Tasks server.
 * @param {string} accessToken Temporary access token. Use it only in the Authorization header.
 * @param {'GET'|'POST'|'PATCH'} [method='GET'] HTTP method.
 * @param {{title: string, notes: string, due: string}} [body] Task fields to write.
 * @returns {Promise<object|undefined>} GET response data, or undefined after a successful write.
 * @throws {TasksApiError} CREDENTIAL_REJECTED for HTTP 401.
 * @throws {TasksApiError} API_ERROR for other HTTP errors, connection errors, or invalid JSON.
 */
async function requestTasks(url, accessToken, method = 'GET', body) {
  let response;
  try {
    response = await fetch(url, {
      method, redirect:'error',
      headers:{Authorization:`Bearer ${accessToken}`, Accept:'application/json',
        ...(body ? {'Content-Type':'application/json'} : {})},
      ...(body ? {body:JSON.stringify(body)} : {}),
      signal:AbortSignal.timeout(30000)
    });
  } catch {
    throw new TasksApiError(
      'API_ERROR', `Google Tasks ${method} request failed.
      Retry by rereading tasks; writes are not retried automatically.`
    );
  }
  if (!response.ok) {
    throw new TasksApiError(response.status === 401 ? 'CREDENTIAL_REJECTED' : 'API_ERROR',
      `Google Tasks ${method} request failed (HTTP ${response.status}).`);
  }
  if (method !== 'GET') return;
  try {return await response.json();} catch {
    throw new TasksApiError('API_ERROR', 'Google Tasks returned invalid task-list JSON.');
  }
}

/**
 * Read all pages of pending tasks from the selected list.
 *
 * Request up to 100 tasks for each page.
 * Do not request completed, hidden, or deleted tasks.
 * If Google returns completed or deleted tasks, ignore them.
 * Require the needsAction status for every other task.
 * Request only the fields that the update needs.
 * Stop if Google returns a page token that this function has used.
 *
 * @param {string} baseUrl The selected list's tasks URL.
 * @param {string} accessToken Temporary access token. Keep it in memory.
 * @returns {Promise<object[]>} Pending task records, including their Google task IDs.
 * @throws {TasksApiError} If a request fails or response data is invalid.
 */
async function listTasks(baseUrl, accessToken) {
  const tasks = [];
  const seen = new Set();
  let pageToken;
  do {
    const url = new URL(baseUrl);
    url.search = new URLSearchParams(
      {
        maxResults:'100', showCompleted:'false',
        showHidden:'false', showDeleted:'false',
        fields: 'items(id,title,notes,due,status,deleted),nextPageToken'
      });
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    const page = await requestTasks(url, accessToken);
    if (!page || page.error || (page.items !== undefined && !Array.isArray(page.items)) ||
        (page.nextPageToken !== undefined && typeof page.nextPageToken !== 'string')) {
      throw new TasksApiError('API_ERROR', 'Google Tasks returned an invalid tasks page.');
    }
    for (const task of page.items ?? []) {
      if (task?.deleted || task?.status === 'completed') continue;
      if (typeof task?.id !== 'string' || !task.id ||
          task.status !== 'needsAction' ||
          (task.notes !== undefined && typeof task.notes !== 'string')) {
        throw new TasksApiError('API_ERROR', 'Google Tasks returned an invalid task reference.');
      }
      tasks.push(task);
    }
    pageToken = page.nextPageToken;
    if (pageToken) {
      if (seen.has(pageToken)) throw new TasksApiError(
        'API_ERROR', 'Google Tasks repeated a pagination token.'
      );
      seen.add(pageToken);
    }
  } while (pageToken);
  return tasks;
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
  const desired = buildCardTasks(cards);
  const summary = {created:0, updated:0, unchanged:0};
  if (!desired.length) return summary;
  const {accessToken, listId} = await createTasksSession({env, resolveListId:true});
  const baseUrl = `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(listId)}/tasks`;
  const existing = await listTasks(baseUrl, accessToken);
  const plan = desired.map(task => {
    const matches = existing.filter(saved => titleKey(saved.title) === titleKey(task.title));
    if (matches.length > 1) {
      throw new Error('Ambiguous existing card tasks; reconcile duplicates before synchronization.');
    }
    const saved = matches[0];
    const body = {title:task.title, notes:taskNotes(saved?.notes, task), due:task.due};
    const unchanged = saved && saved.title === body.title && saved.notes === body.notes &&
      dateOnly(saved.due) === dateOnly(body.due);
    return {saved, body, unchanged};
  });
  for (const {saved, body, unchanged} of plan) {
    if (unchanged) {
      summary.unchanged++;
    } else if (saved) {
      await requestTasks(`${baseUrl}/${encodeURIComponent(saved.id)}`, accessToken, 'PATCH', body);
      summary.updated++;
    } else {
      await requestTasks(baseUrl, accessToken, 'POST', body);
      summary.created++;
    }
  }
  return summary;
}
