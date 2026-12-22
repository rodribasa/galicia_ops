/**
 * Open a local HTTP session for Banco Galicia and Investments.
 * - Read the login form and submit the /Users/Login password flow.
 * - Keep cookies in memory and follow the observed Investments SSO flow.
 * - Expose the two allowed holdings queries and local cookie cleanup.
 *
 * Do not execute bank page scripts or create a browser fingerprint.
 * Do not solve CAPTCHA or MFA challenges. Stop when interactive access is required.
 * The caller supplies credentials at runtime. This module does not read .env.
 * Import does not start login or print credentials.
 */
import makeFetchCookie from 'fetch-cookie';
import { CookieJar } from 'tough-cookie';
import { load } from 'cheerio';
import { encryptCredentials } from './encrypt-credentials.js';

const bankOrigin = 'https://onlinebanking.bancogalicia.com.ar';
const investmentsOrigin = 'https://inversiones.bancogalicia.com.ar';
const holdingsPaths = new Set(['/inversiones/CompletarDataFIMA', '/inversiones/CompletarDataByA']);

/**
 * @typedef {object} BankSession
 * @property {function(): Promise<import('tough-cookie').Cookie[]>} cookies
 *   Cookies valid for the selected session origin.
 * @property {function(string): Promise<string>} query
 *   POST an allowed holdings path and return JSON text.
 * @property {function(): Promise<void>} close
 *   Block further holdings queries and clear local cookies.
 */

/**
 * Submit the observed login form and open the Investments landing page.
 *
 * Read the form token, RSA public parameters, and message prefix from the fresh login page.
 * Use the same in-memory cookie jar for login, redirects, and Investments SSO.
 * Forward tokenML only to the observed SSO endpoint. Require the expected form method and target.
 * Accept redirects only on the Online Banking and Investments origins.
 * Each request has a 30-second timeout. No page script runs.
 * Clear cookies if login fails. By default, confirm the Investments landing page.
 * With openInvestments false, return after the login response passes the access checks.
 * The later holdings queries still check their protected responses.
 *
 * @param {string} dni Login document number.
 * @param {string} username Login user name.
 * @param {string} password Login password. Never supply the transaction password.
 * @param {object} [options] Login options.
 * @param {typeof fetch} [options.transport=fetch] HTTP request implementation.
 * @param {boolean} [options.openInvestments=true]
 *   Open Investments SSO. Set false for Online Banking queries such as loans.
 * @returns {Promise<BankSession>} Session with local cookies, holdings queries, and cleanup.
 * @throws {Error} If credentials are missing or the login/SSO response is unsupported.
 * @throws {Error} If HTTP access fails or an interactive challenge prevents confirmation.
 */


export async function login(dni, username, password, {
  transport = fetch, openInvestments = true
} = {}) {
  if (![dni, username, password].every(value => typeof value === 'string' && value.trim())) {
    throw new Error('Missing dni, username or password');
  }
  const jar = new CookieJar();
  const request = makeFetchCookie(async (url, options) => {
    // Never forward credentials or session cookies to an unexpected redirect host.
    if (![bankOrigin, investmentsOrigin].includes(new URL(url).origin)) {
      throw new Error('Unexpected authentication redirect');
    }
    return transport(url, {...options, signal:AbortSignal.timeout(30000)});
  }, jar);

  try {
    const page = await request(bankOrigin + '/login');
    if (!page.ok) throw new Error('Login page unavailable');
    const html = await page.text();
    const $ = load(html);
    const form = $('#form1');
    const token = form.find('input[name="__RequestVerificationToken"]').val();
    // Find the public exponent and modulus in the observed RSAKeyPair initialization.
    // The i flag accepts upper- or lowercase hexadecimal digits.
    const rsa = /new\s+RSAKeyPair\(\s*"([\da-f]+)"\s*,\s*""\s*,\s*"([\da-f]+)"\s*\)/i.exec(html);
    // Read the literal prefix before the login message. Do not execute the script.
    const prefix = /encryptedString\(\s*key\s*,\s*"([^"\\]*)"\s*\+/.exec(html)?.[1];
    if (!token || !rsa || !prefix) {
      throw new Error('Unsupported login page: missing form token or encryption parameters');
    }
    const body = new URLSearchParams();
    form.find('input[type="hidden"][name]').each((_, element) => {
      body.append($(element).attr('name'), $(element).val() ?? '');
    });
    body.set('__RequestVerificationToken', token);
    body.set('DocumentNumber', dni);
    body.set('UserName', '0'.repeat(username.length));
    body.set('Password', '0'.repeat(password.length));
    body.set('RememberMe', 'false');
    body.set('EncriptedPassword', encryptCredentials(username, password, {
      exponent:rsa[1], modulus:rsa[2], prefix
    }));
    // DevicePrintAdaptive stays as supplied by the server. No browser fingerprint is fabricated.
    const response = await request(bankOrigin + '/Users/Login', {
      method:'POST', body,
      headers:{Origin:bankOrigin, Referer:bankOrigin + '/login'}
    });
    const responseBody = await response.text();
    const result = load(responseBody);
    const finalPath = new URL(response.url || bankOrigin + '/Users/Login').pathname;
    // Reject known login/challenge paths and pages that still contain login controls.
    if (!response.ok || /login|challenge|captcha|mfa|otp/i.test(finalPath) ||
        result('input[type="password"], #form1, iframe[src*="captcha"]').length) {
      throw new Error('HTTP login not confirmed; the bank may require an interactive check');
    }
    // Loan queries need Online Banking only. Do not start Investments SSO.
    if (!openInvestments) {
      return createSession(request, jar, {loginUrl:response.url, openInvestments:false});
    }
    const investmentsUrl = investmentsOrigin + '/inversiones/inicio';
    if (new URL(response.url).origin !== investmentsOrigin || finalPath !== '/inversiones/inicio') {
      const entry = await request(bankOrigin + '/navigation/menulink/6', {
        headers:{Referer:response.url}
      });
      const entryPage = load(await entry.text());
      const ssoForm = entryPage('input[name="tokenML"]').closest('form');
      const tokenML = ssoForm.find('input[name="tokenML"]').val();
      const action = new URL(ssoForm.attr('action') || '/', entry.url || bankOrigin);
      if (!entry.ok || ssoForm.length !== 1 || !tokenML ||
          action.origin !== investmentsOrigin ||
          action.pathname.toLowerCase() !== '/navigation/ssoentrypoint' ||
          (ssoForm.attr('method') || '').toLowerCase() !== 'post') {
        throw new Error('Investment SSO form missing or unsupported after /navigation/menulink/6');
      }
      // Forward only the freshly issued token to the observed SSO endpoint;
      // never evaluate page scripts.
      const investments = await request(investmentsOrigin + '/Navigation/SSOEntryPoint', {
        method:'POST', body:new URLSearchParams({tokenML}),
        headers:{Origin:bankOrigin, Referer:entry.url}
      });
      const landing = new URL(investments.url || investmentsUrl);
      const investmentBody = await investments.text();
      const investmentPage = load(investmentBody);
      if (landing.pathname.toLowerCase() === '/error/sesionexpirada') {
        throw new Error(
          'Investment access redirected to /Error/SesionExpirada; investment session handoff is not established'
        );
      }
      if (!investments.ok || landing.origin !== investmentsOrigin ||
          landing.pathname.toLowerCase() !== '/inversiones/inicio' ||
          investmentPage('input[type="password"], #form1, iframe[src*="captcha"]').length) {
        throw new Error(
          'Investment session initialization failed; verify the Online Banking investment access/SSO flow'
        );
      }
    }
    return createSession(request, jar, {loginUrl:response.url});
  } catch (error) {
    await jar.removeAllCookies();
    // Exclude transport errors and bank response bodies, which can contain private data.
    const known = new Set([
      'Login page unavailable',
      'Investment SSO form missing or unsupported after /navigation/menulink/6',
      'Investment access redirected to /Error/SesionExpirada; investment session handoff is not established',
      'Investment session initialization failed; verify the Online Banking investment access/SSO flow',
      'Unsupported login page: missing form token or encryption parameters',
      'HTTP login not confirmed; the bank may require an interactive check'
    ]);
    throw new Error(
      known.has(error.message) ? error.message :
        'HTTP login failed; check connectivity and the authentication contract'
    );
  }
}

/**
 * Describe a redirect without exposing its query, fragment, or an unknown path.
 *
 * Return an approved origin and a known path when both are recognized.
 * Use a generic label for an unknown origin, unknown path, absent value, or invalid URL.
 *
 * @param {string|null|undefined} value Redirect location or login landing URL.
 * @param {string} base Base URL used to resolve relative locations.
 * @returns {string} Safe location description for a diagnostic error.
 */
function describeLocation(value, base) {
  if (!value) return 'not provided';
  try {
    const url = new URL(value, base);
    if (![bankOrigin, investmentsOrigin].includes(url.origin)) return 'another origin';
    const knownPaths = [
      '/login', '/users/login', '/inversiones/inicio',
      '/inicio', '/home/index', '/error/sesionexpirada'
    ];
    const path = knownPaths.includes(url.pathname.toLowerCase()) ? url.pathname : '/[other path]';
    return url.origin + path;
  } catch {
    return 'invalid location';
  }
}

/**
 * Create a session interface around the shared HTTP request and cookie jar.
 *
 * Only query can send holdings requests. Its path must be in holdingsPaths.
 * Closing the session clears local cookies. It does not send a bank logout request.
 *
 * @param {typeof fetch} request Cookie-aware HTTP request function.
 * @param {import('tough-cookie').CookieJar} jar In-memory session cookies.
 * @param {object} [options] Login diagnostics.
 * @param {string} [options.loginUrl] Login landing URL. Diagnostics remove private URL parts.
 * @param {boolean} [options.openInvestments=true]
 *   Select Investments cookies and enable holdings queries. False selects Online Banking cookies.
 * @returns {BankSession} Interface used by the callers. Do not log its cookies.
 */
export function createSession(request, jar, {loginUrl, openInvestments = true} = {}) {
  let closed = false;
  return {
    /**
     * Get cookies valid for the selected origin. The result can include Skywalker.
     * @returns {Promise<import('tough-cookie').Cookie[]>} Local cookies. Do not print or persist them.
     */
    cookies: () => jar.getCookies(openInvestments ? investmentsOrigin : bankOrigin),
    /**
     * POST one allowed holdings path with the session cookies.
     * Reject redirects, non-200 status codes, and non-JSON content types.
     * @param {string} path CompletarDataFIMA or CompletarDataByA path from holdingsPaths.
     * @returns {Promise<string>} JSON response text for the holdings parser.
     * @throws {Error} If the session is closed or the path, response, or body read is invalid.
     */
    async query(path) {
      if (closed || !openInvestments || !holdingsPaths.has(path)) throw new Error(
        'Query outside scope or session closed'
      );
      let response;
      try {
        response = await request(investmentsOrigin + path, {
          method:'POST', redirect:'manual',
          headers:{Accept:'application/json, text/javascript, */*; q=0.01',
            Origin:investmentsOrigin, Referer:investmentsOrigin + '/inversiones/inicio',
            'X-Requested-With':'XMLHttpRequest'}
        });
      } catch {
        throw new Error(`${path}: network request failed before receiving an HTTP response`);
      }
      if (response.status >= 300 && response.status < 400) {
        const destination = describeLocation(
          response.headers.get('location'), investmentsOrigin + path
        );
        const landing = describeLocation(loginUrl, bankOrigin);
        const hasCookies = (await jar.getCookies(investmentsOrigin + path)).length > 0;
        throw new Error(`${path}: HTTP ${response.status} redirect to ${destination}; ` +
          `login landing: ${landing}; investment cookies: ${hasCookies ? 'present' : 'absent'}`);
      }
      if (response.status !== 200) {
        throw new Error(`${path}: HTTP ${response.status}; holdings request failed`);
      }
      const contentType = response.headers.get('content-type') ?? '';
      // Accept the JSON media type, with optional parameters such as charset.
      if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
        const kind = /^text\/html(?:\s*;|$)/i.test(contentType) ? 'HTML' : 'non-JSON content';
        throw new Error(`${path}: HTTP 200 returned ${kind}; investment session not confirmed`);
      }
      try {
        return await response.text();
      } catch {
        throw new Error(`${path}: HTTP 200 response body could not be read`);
      }
    },
    /**
     * Prevent further holdings queries and remove all cookies from this local jar.
     * @returns {Promise<void>} Resolves after cookie removal. No bank logout request is sent.
     */
    async close() {
      closed = true;
      await jar.removeAllCookies();
    }
  };
}
