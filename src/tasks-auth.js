/**
 * Local authorization only: npm run tasks:auth -- /absolute/path/outside/repo/client.json
 * Requires macOS and Apple's Swift command-line tools for native Keychain access.
 * No Google Tasks API calls are made. Credentials and tokens are never logged.
 */
import { readFile, realpath } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { relative, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const tasksScope = 'https://www.googleapis.com/auth/tasks';
const tokenEndpoint = 'https://oauth2.googleapis.com/token';
const projectRoot = fileURLToPath(new URL('../', import.meta.url));

class AuthorizationError extends Error {}

export async function readDesktopClient(clientPath) {
  let client;
  try {
    const resolved = await realpath(clientPath);
    const location = relative(await realpath(projectRoot), resolved);
    if (!location.startsWith('../') && location !== '..' && !isAbsolute(location)) {
      throw new AuthorizationError('Keep the OAuth client JSON outside the repository.');
    }
    client = JSON.parse(await readFile(resolved, 'utf8')).installed;
  } catch (error) {
    if (error instanceof AuthorizationError) throw error;
    throw new AuthorizationError('Could not read the desktop OAuth client JSON.');
  }
  if (!client || typeof client.client_id !== 'string' || !client.client_id.trim() ||
      typeof client.client_secret !== 'string' || !client.client_secret.trim()) {
    throw new AuthorizationError('Expected a Google desktop OAuth client JSON with an installed client.');
  }
  // Ignore endpoints in the input file; secrets are sent only to Google's fixed token endpoint.
  return {clientId:client.client_id, clientSecret:client.client_secret};
}

export function createAuthorizationRequest(clientId, redirectUri, state = randomBytes(32).toString('base64url')) {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id:clientId, redirect_uri:redirectUri, response_type:'code',
    scope:tasksScope, access_type:'offline', prompt:'consent select_account',
    include_granted_scopes:'false', state,
    code_challenge:challenge, code_challenge_method:'S256'
  });
  return {url:url.href, verifier, state};
}

function validateCallback(url, expectedState) {
  const states = url.searchParams.getAll('state');
  const supplied = Buffer.from(states[0] ?? '');
  const expected = Buffer.from(expectedState);
  if (states.length !== 1 || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    throw new AuthorizationError('OAuth state verification failed; no credential was saved.');
  }
  if (url.searchParams.has('error')) {
    throw new AuthorizationError('Google authorization was declined or failed; no credential was saved.');
  }
  const codes = url.searchParams.getAll('code');
  if (codes.length !== 1 || !codes[0].trim()) {
    throw new AuthorizationError('Google did not return an authorization code.');
  }
  return codes[0];
}

async function startCallback(expectedState, signal, timeoutMs) {
  let resolveCode;
  let rejectCode;
  let redirectUri;
  let settled = false;
  const code = new Promise((resolve, reject) => {resolveCode = resolve; rejectCode = reject;});
  // Browser launch can still be pending when cancellation or the callback arrives.
  code.catch(() => {});
  const server = createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy', "default-src 'none'");
    response.setHeader('Content-Type', 'text/plain; charset=utf-8');
    let url;
    try {url = new URL(request.url, redirectUri);} catch {
      response.writeHead(400).end('Invalid callback.');
      return;
    }
    if (request.method !== 'GET' || url.pathname !== '/oauth2/callback' ||
        request.headers.host !== new URL(redirectUri).host || settled) {
      response.writeHead(404).end('Not found.');
      return;
    }
    try {
      const value = validateCallback(url, expectedState);
      settled = true;
      response.end('Authorization received. Return to your terminal.', () => resolveCode(value));
    } catch (error) {
      settled = true;
      response.writeHead(400).end('Authorization failed. Return to your terminal.', () => rejectCode(error));
    }
  });
  server.headersTimeout = 10000;
  server.requestTimeout = 10000;
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
  } catch {
    throw new AuthorizationError('Could not start the OAuth callback on 127.0.0.1.');
  }
  redirectUri = `http://127.0.0.1:${server.address().port}/oauth2/callback`;
  const abort = () => rejectCode(new AuthorizationError('Google Tasks authorization was cancelled.'));
  signal?.addEventListener('abort', abort, {once:true});
  if (signal?.aborted) abort();
  const timer = setTimeout(() => rejectCode(new AuthorizationError('Google Tasks authorization timed out.')), timeoutMs);
  return {
    redirectUri, code,
    async close() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      await new Promise(resolve => {
        server.close(resolve);
        server.closeAllConnections();
      });
    }
  };
}

function runProcess(command, args, input, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {stdio:['pipe', 'ignore', 'ignore'], signal});
    child.once('error', () => reject(new AuthorizationError('Could not run the required macOS helper.')));
    child.once('close', status => status === 0 ? resolve() :
      reject(new AuthorizationError('The macOS helper failed; no token was printed.')));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

async function openBrowser(url, signal) {
  await runProcess('/usr/bin/open', [url], undefined, signal);
}

async function storeRefreshToken(clientId, refreshToken, signal) {
  // stdin keeps the token out of argv, shell history, environment variables and logs.
  const helper = fileURLToPath(new URL('./tasks-keychain.swift', import.meta.url));
  await runProcess('/usr/bin/swift', [helper], JSON.stringify({clientId, refreshToken}), signal);
}

export async function authorizeTasks(clientPath, {
  launchBrowser = openBrowser, saveRefreshToken = storeRefreshToken,
  platform = process.platform, signal, timeoutMs = 300000
} = {}) {
  if (platform !== 'darwin') throw new AuthorizationError('tasks:auth requires macOS Keychain.');
  const client = await readDesktopClient(clientPath);
  // The authorization request is built after binding the callback's ephemeral port.
  const state = randomBytes(32).toString('base64url');
  const callback = await startCallback(state, signal, timeoutMs);
  try {
    const request = createAuthorizationRequest(client.clientId, callback.redirectUri, state);
    if (signal?.aborted) throw new AuthorizationError('Google Tasks authorization was cancelled.');
    await launchBrowser(request.url, signal);
    const code = await callback.code;
    let tokens;
    try {
      const response = await fetch(tokenEndpoint, {
        method:'POST', redirect:'error',
        headers:{'Content-Type':'application/x-www-form-urlencoded'},
        body:new URLSearchParams({
          client_id:client.clientId, client_secret:client.clientSecret,
          code, code_verifier:request.verifier,
          redirect_uri:callback.redirectUri, grant_type:'authorization_code'
        }),
        signal:signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000)
      });
      if (!response.ok) throw new Error();
      tokens = await response.json();
      if (!tokens || tokens.error) throw new Error();
    } catch {
      throw new AuthorizationError('Google OAuth token exchange failed; existing Keychain credentials were not changed.');
    }
    if (tokens.scope !== undefined && (typeof tokens.scope !== 'string' ||
        tokens.scope.trim().split(/\s+/).some(scope => scope !== tasksScope) || !tokens.scope.trim())) {
      throw new AuthorizationError('Google did not grant only the requested Tasks scope; no credential was saved.');
    }
    if (typeof tokens.refresh_token !== 'string' || !tokens.refresh_token.trim()) return {saved:false};
    if (signal?.aborted) throw new AuthorizationError('Google Tasks authorization was cancelled.');
    await saveRefreshToken(client.clientId, tokens.refresh_token, signal);
    return {saved:true};
  } finally {
    await callback.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  try {
    if (process.argv.length !== 3) throw new AuthorizationError('Usage: npm run tasks:auth -- /absolute/path/outside/repo/client.json');
    const {saved} = await authorizeTasks(process.argv[2], {signal:controller.signal});
    console.log(saved ? 'Refresh token saved in macOS Keychain.' :
      'Google did not return a refresh token. Existing Keychain credentials were not changed.');
  } catch (error) {
    console.error(error instanceof AuthorizationError ? error.message : 'Google Tasks authorization failed; no credentials were printed.');
    process.exitCode = 1;
  } finally {
    process.removeListener('SIGINT', cancel);
    process.removeListener('SIGTERM', cancel);
  }
}
