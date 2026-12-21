/**
 * Authorization/list discovery only: npm run tasks:check
 * Reads GOOGLE_TASKS_CLIENT_ID, GOOGLE_TASKS_CLIENT_SECRET,
 * GOOGLE_TASKS_REFRESH_TOKEN and GOOGLE_TASKS_LIST_NAME from the environment.
 * Does not load .env, access Keychain, authorize interactively or read/write tasks.
 */
import { pathToFileURL } from 'node:url';

class TasksCheckError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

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
    throw new TasksCheckError('API_ERROR', 'Google OAuth token endpoint could not be reached.');
  }
  if ([400, 401, 403].includes(response.status)) {
    throw new TasksCheckError('CREDENTIAL_REJECTED', 'Google rejected the OAuth credentials or refresh token.');
  }
  if (!response.ok) {
    throw new TasksCheckError('API_ERROR', `Google OAuth token endpoint failed (HTTP ${response.status}).`);
  }
  let tokens;
  try {tokens = await response.json();} catch {
    throw new TasksCheckError('API_ERROR', 'Google OAuth token endpoint returned an invalid response.');
  }
  if (tokens?.error || typeof tokens?.access_token !== 'string' || !tokens.access_token.trim()) {
    throw new TasksCheckError('API_ERROR', 'Google OAuth token endpoint did not return a valid access token.');
  }
  return tokens.access_token;
}

export async function checkTasks({env = process.env} = {}) {
  const required = ['GOOGLE_TASKS_CLIENT_ID', 'GOOGLE_TASKS_CLIENT_SECRET',
    'GOOGLE_TASKS_REFRESH_TOKEN', 'GOOGLE_TASKS_LIST_NAME'];
  const missing = required.filter(name => typeof env[name] !== 'string' || !env[name].trim());
  if (missing.length) {
    throw new TasksCheckError('CONFIGURATION_MISSING', `Missing configuration: ${missing.join(', ')}.`);
  }
  const accessToken = await refreshAccessToken(env);
  let matches = 0;
  let pageToken;
  const visitedPages = new Set();
  do {
    const url = new URL('https://tasks.googleapis.com/tasks/v1/users/@me/lists');
    url.searchParams.set('maxResults', '1000');
    // Request titles only: no list IDs, task contents or default-list fallback.
    url.searchParams.set('fields', 'items(title),nextPageToken');
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    let response;
    try {
      response = await fetch(url, {
        method:'GET', redirect:'error',
        headers:{Authorization:`Bearer ${accessToken}`, Accept:'application/json'},
        signal:AbortSignal.timeout(30000)
      });
    } catch {
      throw new TasksCheckError('API_ERROR', 'Google Tasks tasklists.list could not be reached.');
    }
    if (response.status === 401) {
      throw new TasksCheckError('CREDENTIAL_REJECTED', 'Google Tasks rejected the temporary access token.');
    }
    if (!response.ok) {
      throw new TasksCheckError('API_ERROR', `Google Tasks tasklists.list failed (HTTP ${response.status}).`);
    }
    let page;
    try {page = await response.json();} catch {
      throw new TasksCheckError('API_ERROR', 'Google Tasks tasklists.list returned invalid JSON.');
    }
    if (!page || typeof page !== 'object' || page.error ||
        (page.items !== undefined && !Array.isArray(page.items)) ||
        (page.nextPageToken !== undefined && typeof page.nextPageToken !== 'string')) {
      throw new TasksCheckError('API_ERROR', 'Google Tasks tasklists.list returned an invalid page.');
    }
    for (const list of page.items ?? []) {
      if (typeof list?.title !== 'string') {
        throw new TasksCheckError('API_ERROR', 'Google Tasks tasklists.list returned a list without a title.');
      }
      if (list.title === env.GOOGLE_TASKS_LIST_NAME) matches++;
    }
    pageToken = page.nextPageToken;
    if (pageToken) {
      if (visitedPages.has(pageToken)) {
        throw new TasksCheckError('API_ERROR', 'Google Tasks tasklists.list repeated a pagination token.');
      }
      visitedPages.add(pageToken);
    }
  } while (pageToken);
  if (!matches) throw new TasksCheckError('LIST_NOT_FOUND', 'The target Google Tasks list was not found.');
  if (matches > 1) {
    throw new TasksCheckError('LIST_AMBIGUOUS', 'More than one Google Tasks list has the configured target title.');
  }
  return {authenticated:true, listFound:true};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await checkTasks();
    console.log('Google Tasks authentication succeeded; exactly one target list was found.');
  } catch (error) {
    console.error(error instanceof TasksCheckError ? `${error.code}: ${error.message}` :
      'API_ERROR: Google Tasks check failed; no credentials or response bodies were printed.');
    process.exitCode = 1;
  }
}
