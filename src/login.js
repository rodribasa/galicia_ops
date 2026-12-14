import makeFetchCookie from 'fetch-cookie';
import { CookieJar } from 'tough-cookie';
import { load } from 'cheerio';
import { encryptCredentials } from './encrypt-credentials.js';

const bankOrigin = 'https://onlinebanking.bancogalicia.com.ar';
const investmentsOrigin = 'https://inversiones.bancogalicia.com.ar';
const holdingsPaths = new Set(['/inversiones/CompletarDataFIMA', '/inversiones/CompletarDataByA']);

export async function login(dni, username, password, {transport = fetch} = {}) {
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
    const rsa = /new\s+RSAKeyPair\(\s*"([\da-f]+)"\s*,\s*""\s*,\s*"([\da-f]+)"\s*\)/i.exec(html);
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
    if (!response.ok || /login|challenge|captcha|mfa|otp/i.test(finalPath) ||
        result('input[type="password"], #form1, iframe[src*="captcha"]').length) {
      throw new Error('HTTP login not confirmed; the bank may require an interactive check');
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
          action.origin !== investmentsOrigin || action.pathname.toLowerCase() !== '/navigation/ssoentrypoint' ||
          (ssoForm.attr('method') || '').toLowerCase() !== 'post') {
        throw new Error('Investment SSO form missing or unsupported after /navigation/menulink/6');
      }
      // Forward only the freshly issued token to the observed SSO endpoint; never evaluate page scripts.
      const investments = await request(investmentsOrigin + '/Navigation/SSOEntryPoint', {
        method:'POST', body:new URLSearchParams({tokenML}),
        headers:{Origin:bankOrigin, Referer:entry.url}
      });
      const landing = new URL(investments.url || investmentsUrl);
      const investmentBody = await investments.text();
      const investmentPage = load(investmentBody);
      if (landing.pathname.toLowerCase() === '/error/sesionexpirada') {
        throw new Error('Investment access redirected to /Error/SesionExpirada; investment session handoff is not established');
      }
      if (!investments.ok || landing.origin !== investmentsOrigin ||
          landing.pathname.toLowerCase() !== '/inversiones/inicio' ||
          investmentPage('input[type="password"], #form1, iframe[src*="captcha"]').length) {
        throw new Error('Investment session initialization failed; verify the Online Banking investment access/SSO flow');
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
    throw new Error(known.has(error.message) ? error.message : 'HTTP login failed; check connectivity and the authentication contract');
  }
}

function describeLocation(value, base) {
  if (!value) return 'not provided';
  try {
    const url = new URL(value, base);
    if (![bankOrigin, investmentsOrigin].includes(url.origin)) return 'another origin';
    const knownPaths = ['/login', '/users/login', '/inversiones/inicio', '/inicio', '/home/index', '/error/sesionexpirada'];
    const path = knownPaths.includes(url.pathname.toLowerCase()) ? url.pathname : '/[other path]';
    return url.origin + path;
  } catch {
    return 'invalid location';
  }
}

export function createSession(request, jar, {loginUrl} = {}) {
  let closed = false;
  return {
    cookies: () => jar.getCookies(investmentsOrigin),
    async query(path) {
      if (closed || !holdingsPaths.has(path)) throw new Error('Query outside scope or session closed');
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
        const destination = describeLocation(response.headers.get('location'), investmentsOrigin + path);
        const landing = describeLocation(loginUrl, bankOrigin);
        const hasCookies = (await jar.getCookies(investmentsOrigin + path)).length > 0;
        throw new Error(`${path}: HTTP ${response.status} redirect to ${destination}; ` +
          `login landing: ${landing}; investment cookies: ${hasCookies ? 'present' : 'absent'}`);
      }
      if (response.status !== 200) {
        throw new Error(`${path}: HTTP ${response.status}; holdings request failed`);
      }
      const contentType = response.headers.get('content-type') ?? '';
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
    async close() {
      closed = true;
      await jar.removeAllCookies();
    }
  };
}
