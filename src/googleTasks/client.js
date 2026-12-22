/**
 * Get an OAuth access token and find the target Google Tasks list.
 *
 * This module calls only the Google OAuth token endpoint and tasklists.list.
 * It does not open the consent screen, read task contents, or write tasks.
 * It does not load .env, read Keychain, or save tokens.
 * Import does not start a request.
 */

/**
 * @typedef {object} TasksEnvironment
 * @property {string} GOOGLE_TASKS_CLIENT_ID OAuth client ID for the refresh token.
 * @property {string} GOOGLE_TASKS_CLIENT_SECRET Secret for that OAuth client.
 * @property {string} GOOGLE_TASKS_REFRESH_TOKEN Refresh token from a previous authorization.
 * @property {string} GOOGLE_TASKS_LIST_NAME Exact target list title. There is no default list.
 */

/**
 * @typedef {object} TasksSession
 * @property {string} accessToken Temporary token. Keep it in memory. Do not print or save it.
 * @property {string|undefined} listId Target list ID. Request this field only when the caller needs it.
 */

/**
 * @typedef {'CONFIGURATION_MISSING'|'CREDENTIAL_REJECTED'|'API_ERROR'|'LIST_NOT_FOUND'|'LIST_AMBIGUOUS'} TasksErrorCode
 */

/**
 * Represent a failure with a stable code and a message that is safe to log.
 * Do not add credentials, response bodies, or Authorization headers to the error.
 */
export class TasksApiError extends Error {
  /**
   * Create an error for the caller.
   * @param {TasksErrorCode} code Failure category.
   * @param {string} message Safe description. It can include the HTTP status.
   */
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/**
 * Exchange a refresh token for a temporary access token.
 *
 * Send the refresh_token grant to the fixed Google OAuth token endpoint.
 * Reject redirects. Stop the request after 30 seconds.
 * Do not request more permissions or open the consent screen.
 * Do not save a refresh token from the response.
 *
 * @param {TasksEnvironment} env Configuration already checked by createTasksSession.
 * @returns {Promise<string>} Temporary access token. Do not print or save it.
 * @throws {TasksApiError} CREDENTIAL_REJECTED for HTTP 400, 401, or 403.
 * @throws {TasksApiError} API_ERROR for connection errors, other HTTP errors, invalid JSON, or a missing access token.
 */
async function refreshAccessToken(env) {
  let response;
  try {
    response = await fetch('https://oauth2.googleapis.com/token', {
      method:'POST', redirect:'error',
      headers:{'Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({
        client_id:env.GOOGLE_TASKS_CLIENT_ID,
        client_secret:env.GOOGLE_TASKS_CLIENT_SECRET,
        refresh_token:env.GOOGLE_TASKS_REFRESH_TOKEN,
        grant_type:'refresh_token'
      }),
      signal:AbortSignal.timeout(30000)
    });
  } catch {
    throw new TasksApiError('API_ERROR', 'Google OAuth token endpoint could not be reached.');
  }
  if ([400, 401, 403].includes(response.status)) {
    throw new TasksApiError(
      'CREDENTIAL_REJECTED', 'Google rejected the OAuth credentials or refresh token.'
    );
  }
  if (!response.ok) {
    throw new TasksApiError(
      'API_ERROR', `Google OAuth token endpoint failed (HTTP ${response.status}).`
    );
  }
  let tokens;
  try {tokens = await response.json();} catch {
    throw new TasksApiError(
      'API_ERROR', 'Google OAuth token endpoint returned an invalid response.'
    );
  }
  if (tokens?.error || typeof tokens?.access_token !== 'string' || !tokens.access_token.trim()) {
    throw new TasksApiError(
      'API_ERROR', 'Google OAuth token endpoint did not return a valid access token.'
    );
  }
  return tokens.access_token;
}

/**
 * Get access and find exactly one list with the configured title.
 *
 * Check all four configuration values before the first request.
 * Get one temporary access token. Then read all tasklists.list pages.
 * Request up to 1000 lists for each page.
 * Do not stop after the first match. A later page can contain another matching title.
 * Stop if Google returns the same page token again.
 *
 * Compare list titles exactly. Letter case and spaces must match.
 * This rule differs from the rule for matching card task titles.
 * Do not use @default. Do not create a missing list.
 *
 * If resolveListId is false, request only list titles.
 * If resolveListId is true, also request IDs and check the target ID.
 * Do not print or return other lists.
 *
 * The result is an object with credentials in memory. It is not a persistent connection.
 * It needs no close call. It does not store or automatically renew tokens.
 *
 * @param {object} [options] Runtime options.
 * @param {TasksEnvironment} [options.env=process.env] OAuth credentials and exact target list title.
 * @param {boolean} [options.resolveListId=false] True to request and check the target list ID.
 * @returns {Promise<TasksSession>} Access token and the target ID, if requested.
 * @throws {TasksApiError} CONFIGURATION_MISSING if a required value is absent or blank.
 * @throws {TasksApiError} CREDENTIAL_REJECTED if Google rejects the credentials or access token.
 * @throws {TasksApiError} API_ERROR if a request fails or response data is invalid.
 * @throws {TasksApiError} LIST_NOT_FOUND if no list title matches after all pages.
 * @throws {TasksApiError} LIST_AMBIGUOUS if more than one list title matches after all pages.
 */
export async function createTasksSession({
  env = process.env,
  resolveListId = false
} = {}) {
  const required = ['GOOGLE_TASKS_CLIENT_ID', 'GOOGLE_TASKS_CLIENT_SECRET',
    'GOOGLE_TASKS_REFRESH_TOKEN', 'GOOGLE_TASKS_LIST_NAME'];
  const missing = required.filter(name => typeof env[name] !== 'string' || !env[name].trim());
  if (missing.length) {
    throw new TasksApiError(
      'CONFIGURATION_MISSING', `Missing configuration: ${missing.join(', ')}.`
    );
  }
  const accessToken = await refreshAccessToken(env);
  let matches = 0;
  let listId;
  let pageToken;
  const visitedPages = new Set();
  do {
    const url = new URL('https://tasks.googleapis.com/tasks/v1/users/@me/lists');
    url.searchParams.set('maxResults', '1000');
    // The read-only check needs titles only. Card updates also need the target list ID.
    url.searchParams.set(
      'fields',
      resolveListId ? 'items(id,title),nextPageToken' :
        'items(title),nextPageToken'
    );
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    let response;
    try {
      response = await fetch(url, {
        method:'GET', redirect:'error',
        headers:{Authorization:`Bearer ${accessToken}`, Accept:'application/json'},
        signal:AbortSignal.timeout(30000)
      });
    } catch {
      throw new TasksApiError('API_ERROR', 'Google Tasks tasklists.list could not be reached.');
    }
    if (response.status === 401) {
      throw new TasksApiError(
        'CREDENTIAL_REJECTED', 'Google Tasks rejected the temporary access token.'
      );
    }
    if (!response.ok) {
      throw new TasksApiError(
        'API_ERROR', `Google Tasks tasklists.list failed (HTTP ${response.status}).`
      );
    }
    let page;
    try {page = await response.json();} catch {
      throw new TasksApiError('API_ERROR', 'Google Tasks tasklists.list returned invalid JSON.');
    }
    if (!page || typeof page !== 'object' || page.error ||
        (page.items !== undefined && !Array.isArray(page.items)) ||
        (page.nextPageToken !== undefined && typeof page.nextPageToken !== 'string')) {
      throw new TasksApiError(
        'API_ERROR', 'Google Tasks tasklists.list returned an invalid page.'
      );
    }
    for (const list of page.items ?? []) {
      if (typeof list?.title !== 'string') {
        throw new TasksApiError(
          'API_ERROR', 'Google Tasks tasklists.list returned a list without a title.'
        );
      }
      if (list.title === env.GOOGLE_TASKS_LIST_NAME) {
        matches++;
        if (resolveListId && (typeof list.id !== 'string' || !list.id)) {
          throw new TasksApiError(
            'API_ERROR', 'Google Tasks returned the target list without an ID.'
          );
        }
        listId = list.id;
      }
    }
    pageToken = page.nextPageToken;
    if (pageToken) {
      if (visitedPages.has(pageToken)) {
        throw new TasksApiError(
          'API_ERROR', 'Google Tasks tasklists.list repeated a pagination token.'
        );
      }
      visitedPages.add(pageToken);
    }
  } while (pageToken);
  if (!matches) throw new TasksApiError(
    'LIST_NOT_FOUND', 'The target Google Tasks list was not found.'
  );
  if (matches > 1) {
    throw new TasksApiError(
      'LIST_AMBIGUOUS', 'More than one Google Tasks list has the configured target title.'
    );
  }
  return {accessToken, listId};
}

