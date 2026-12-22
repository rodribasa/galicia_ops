/**
 * Create or update pending reminders by title in the configured Google Tasks list.
 * Read all pages before writes. Preserve completed tasks and personal notes.
 * Writes are sequential, without automatic retries or transaction rollback.
 */
import { createTasksSession, TasksApiError } from './client.js';

/**
 * @typedef {object} DesiredTask
 * @property {string} title Task title, compared without case or surrounding spaces.
 * @property {string} due Calendar date at midnight UTC in RFC3339 format.
 * @property {string} block Managed notes, including the Galicia Ops markers.
 */

/**
 * @typedef {object} TaskSummary
 * @property {number} created Number of tasks created.
 * @property {number} updated Number of tasks updated.
 * @property {number} unchanged Number of tasks with no changes.
 */
const startMarker = '[Galicia Ops]';
const endMarker = '[/Galicia Ops]';
const legacyPrefix = '[Galicia Ops:';

/**
 * Read the date without its time.
 * @param {unknown} value Stored date.
 * @returns {string|null} Calendar date, or null.
 */
const dateOnly = value => typeof value === 'string' ? value.slice(0, 10) : null;

/**
 * Normalize a title for matching pending tasks.
 * @param {unknown} value Stored title.
 * @returns {string} Lowercase title without surrounding spaces.
 */
const titleKey = value => typeof value === 'string' ? value.trim().toLowerCase() : '';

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
 * @param {DesiredTask} desired Required task description.
 * @returns {string} Complete value for the Google Tasks notes field.
 * @throws {Error} If a marked block has no closing marker.
 */
function taskNotes(existingNotes, desired) {
  const notes = existingNotes ?? '';
  let start = notes.indexOf(startMarker);
  if (start === -1) start = notes.indexOf(legacyPrefix);
  if (start !== -1) {
    const end = notes.indexOf(endMarker, start);
    if (end === -1) throw new Error('Malformed managed task notes; no tasks were written.');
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
 * Match only pending task titles. Stop on duplicate matches before any write.
 * Update title, notes, and due date. Do not change completion status.
 * A completed task permits creation of a new pending task with the same title.
 * Run one writer at a time to avoid concurrent duplicate creation.
 * @param {DesiredTask[]} desired Validated task descriptions.
 * @param {object} [options] Runtime configuration.
 * @param {import('./client.js').TasksEnvironment} [options.env=process.env]
 *   OAuth credentials and the exact target list title.
 * @returns {Promise<TaskSummary>} Counts without private task data.
 * @throws {Error} If existing notes or title matches are ambiguous.
 * @throws {TasksApiError} If authentication or a request fails.
 */
export async function syncPendingTasks(desired, {env = process.env} = {}) {
  const summary = {created:0, updated:0, unchanged:0};
  if (!desired.length) return summary;
  const {accessToken, listId} = await createTasksSession({env, resolveListId:true});
  const baseUrl = `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(listId)}/tasks`;
  const existing = await listTasks(baseUrl, accessToken);
  const plan = desired.map(task => {
    const matches = existing.filter(saved => titleKey(saved.title) === titleKey(task.title));
    if (matches.length > 1) {
      throw new Error('Ambiguous existing tasks; reconcile duplicates before synchronization.');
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
