import test from 'node:test';
import assert from 'node:assert/strict';
import { constants, generateKeyPairSync, privateDecrypt } from 'node:crypto';
import { login, createSession } from '../src/login.js';
import { CookieJar } from 'tough-cookie';
import { runHoldings } from '../src/run-holdings.js';
import { encryptCredentials } from '../src/encrypt-credentials.js';

const {publicKey, privateKey} = generateKeyPairSync('rsa', {modulusLength:1024});
const jwk = publicKey.export({format:'jwk'});
const rsa = {
  exponent:Buffer.from(jwk.e, 'base64url').toString('hex'),
  modulus:Buffer.from(jwk.n, 'base64url').toString('hex'), prefix:'synthetic-prefix'
};
const env = {GALICIA_DNI:'synthetic-document', GALICIA_USUARIO:'synthetic-user', GALICIA_PASSWORD:'1234'};
const paths = ['/inversiones/CompletarDataFIMA', '/inversiones/CompletarDataByA'];

function decrypt(encrypted) {
  return encrypted.split(' ').map(block => {
    const padded = privateDecrypt({key:privateKey, padding:constants.RSA_NO_PADDING},
      Buffer.from(block.padStart(256, '0'), 'hex'));
    assert.equal(padded[0], 0);
    assert.equal(padded[1], 2);
    const separator = padded.indexOf(0, 2);
    assert.ok(separator >= 10);
    return padded.subarray(separator + 1).toString('latin1');
  }).join('');
}

function syntheticBank({rejectLogin = false, rejectHoldings = false, unexpectedRedirect = false, bankLanding = false, rejectInitialization = false, expiredInitialization = false, missingSso = false, unsafeSso = false} = {}) {
  const requests = [];
  const transport = async (url, options) => {
    requests.push({url, options});
    const path = new URL(url).pathname;
    let response;
    if (path === '/login') {
      response = new Response(`<form id="form1"><input type="hidden" name="__RequestVerificationToken" value="synthetic-token"></form>
        <script>key = new RSAKeyPair("${rsa.exponent}", "", "${rsa.modulus}");
        var enc = encryptedString(key, "${rsa.prefix}" + "\\\\" + message);</script>`, {
        headers:{'Set-Cookie':'initial=synthetic; Path=/; Secure; HttpOnly'}
      });
    } else if (path === '/Users/Login') {
      assert.match(options.headers.cookie, /initial=synthetic/);
      const body = options.body;
      assert.equal(body.get('__RequestVerificationToken'), 'synthetic-token');
      assert.equal(body.get('UserName'), '0'.repeat(env.GALICIA_USUARIO.length));
      assert.equal(body.get('Password'), '0000');
      assert.equal(body.get('DocumentNumber'), env.GALICIA_DNI);
      assert.ok(decrypt(body.get('EncriptedPassword')).startsWith(rsa.prefix + '\\'));
      response = rejectLogin ? new Response('<form id="form1"><input type="password"></form>') :
        new Response(null, {status:302, headers:{
          Location:unexpectedRedirect ? 'https://unexpected.invalid/' : (bankLanding ? 'https://onlinebanking.bancogalicia.com.ar/inicio' : 'https://inversiones.bancogalicia.com.ar/inversiones/inicio'),
          'Set-Cookie':'session=synthetic; Domain=bancogalicia.com.ar; Path=/; Secure; HttpOnly'
        }});
    } else if (path === '/Error/SesionExpirada') {
      response = new Response('<h5>Finalizó el tiempo de tu sesión</h5>');
    } else if (path === '/inicio') {
      response = new Response('<main>synthetic online banking</main>');
    } else if (path === '/navigation/menulink/6') {
      assert.match(options.headers.cookie, /session=synthetic/);
      response = new Response(null, {status:302, headers:{Location:'/navigation/showexternal/80'}});
    } else if (path === '/navigation/showexternal/80') {
      response = missingSso ? new Response('<main>No SSO form</main>') : new Response(`
        <form method="POST" action="${unsafeSso ? 'https://unexpected.invalid/' : 'https://inversiones.bancogalicia.com.ar/Navigation/SSOEntryPoint'}">
          <input type="hidden" name="tokenML" value="synthetic+token/&amp;=">
        </form>`);
    } else if (path === '/Navigation/SSOEntryPoint') {
      assert.equal(options.method, 'POST');
      assert.equal(options.body.get('tokenML'), 'synthetic+token/&=');
      assert.equal(options.body.size, 1);
      assert.equal(options.headers.Origin, 'https://onlinebanking.bancogalicia.com.ar');
      assert.match(options.headers.cookie, /session=synthetic/);
      response = new Response(null, {status:302, headers:{
        Location:'/Navigation/MenuLink/80',
        'Set-Cookie':'sso=synthetic; Path=/; Secure; HttpOnly'
      }});
    } else if (path === '/Navigation/MenuLink/80') {
      assert.match(options.headers.cookie, /sso=synthetic/);
      assert.notEqual(options.method, 'POST');
      response = new Response(null, {status:302, headers:{Location:'/inversiones/inicio'}});
    } else if (path === '/inversiones/inicio') {
      assert.match(options.headers.cookie, /session=synthetic/);
      assert.doesNotMatch(options.headers.cookie, /initial=/);
      response = expiredInitialization ? new Response(null, {status:302, headers:{Location:'https://onlinebanking.bancogalicia.com.ar/Error/SesionExpirada'}}) : rejectInitialization ? new Response(null, {status:302, headers:{Location:'https://onlinebanking.bancogalicia.com.ar/login'}}) :
        new Response('<main>synthetic landing page</main>', {headers:{'Set-Cookie':'investments=synthetic; Path=/; Secure; HttpOnly'}});
    } else if (paths.includes(path)) {
      assert.match(options.headers.cookie, /session=synthetic/);
      assert.match(options.headers.cookie, /investments=synthetic/);
      assert.equal(options.method, 'POST');
      assert.equal(options.redirect, 'manual');
      response = rejectHoldings ? new Response('<html>login</html>', {status:401}) :
        new Response('{"amount":"1.234,50"}', {headers:{'Content-Type':'application/json'}});
    } else {
      assert.fail('Unexpected request: ' + path);
    }
    Object.defineProperty(response, 'url', {value:url});
    return response;
  };
  return {transport, requests};
}

test('RSA output preserves the original message, padding and block format', () => {
  for (const username of ['synthetic-user', 'a'.repeat(160)]) {
    const encrypted = encryptCredentials(username, '1234', rsa);
    const base64 = value => Buffer.from(value, 'latin1').toString('base64');
    assert.equal(decrypt(encrypted), rsa.prefix + '\\' + base64(base64(username) + '\\' + base64('1234')));
    assert.match(encrypted, /^[a-f0-9]+(?: [a-f0-9]+)*$/);
  }
});

test('missing credentials never send requests', async () => {
  const transport = () => assert.fail('No request expected');
  await assert.rejects(login('', 'user', '1234', {transport}), /Missing/);
});

test('rejected login and unexpected redirect do not expose credentials', async () => {
  for (const options of [{rejectLogin:true}, {unexpectedRedirect:true}]) {
    const bank = syntheticBank(options);
    await assert.rejects(login(...Object.values(env), {transport:bank.transport}), error => {
      assert.doesNotMatch(error.message, /synthetic-token|synthetic-user|1234/);
      return true;
    });
    assert.equal(bank.requests.filter(({url}) => new URL(url).hostname === 'unexpected.invalid').length, 0);
  }
});

test('session rejects unrelated endpoints and expired authentication', async () => {
  const bank = syntheticBank({rejectHoldings:true});
  const session = await login(...Object.values(env), {transport:bank.transport});
  const count = bank.requests.length;
  await assert.rejects(session.query('/transferir'), /scope/);
  assert.equal(bank.requests.length, count);
  await assert.rejects(session.query(paths[0]), /HTTP 401/);
  await session.close();
  await session.close();
});

test('runner closes the session when a query fails', async () => {
  let closed = false;
  await assert.rejects(runHoldings({startSession:async () => ({
    query:async () => {throw new Error('synthetic failure');},
    close:async () => {closed = true;}
  })}), /synthetic failure/);
  assert.equal(closed, true);
});


test('query errors identify the endpoint and response type without exposing response data', async () => {
  for (const [status, contentType, expected] of [
    [302, 'text/html', /HTTP 302 redirect/],
    [403, 'text/html', /HTTP 403/],
    [200, 'text/html; charset=utf-8', /HTTP 200 returned HTML/],
    [200, 'text/plain', /HTTP 200 returned non-JSON content/]
  ]) {
    const session = createSession(async (_, options) => {
      assert.equal(options.redirect, 'manual');
      return new Response('synthetic-private-body', {status, headers:{
        'Content-Type':contentType, Location:'https://example.invalid/?token=synthetic-secret'
      }});
    }, new CookieJar());
    await assert.rejects(session.query(paths[0]), error => {
      assert.ok(error.message.startsWith(paths[0] + ':'));
      assert.match(error.message, expected);
      assert.doesNotMatch(error.message, /synthetic-private-body|synthetic-secret/);
      return true;
    });
    await session.close();
  }
});

test('network failures do not expose the underlying error', async () => {
  const session = createSession(async () => {throw new Error('synthetic-secret');}, new CookieJar());
  await assert.rejects(session.query(paths[0]), error => {
    assert.match(error.message, /network request failed/);
    assert.doesNotMatch(error.message, /synthetic-secret/);
    return true;
  });
  await session.close();
});


test('redirect diagnostics include known destinations but omit query tokens and unknown paths', async () => {
  for (const [location, expected] of [
    ['https://onlinebanking.bancogalicia.com.ar/Users/Login?token=synthetic-secret', /redirect to https:\/\/onlinebanking.bancogalicia.com.ar\/Users\/Login/],
    ['/sensitive-name/synthetic-secret?token=private', /redirect to https:\/\/inversiones.bancogalicia.com.ar\/\[other path\]/]
  ]) {
    const session = createSession(async () => new Response(null, {status:302, headers:{Location:location}}),
      new CookieJar(), {loginUrl:'https://onlinebanking.bancogalicia.com.ar/Home/Index?private=synthetic-secret'});
    await assert.rejects(session.query(paths[0]), error => {
      assert.match(error.message, expected);
      assert.match(error.message, /login landing: https:\/\/onlinebanking.bancogalicia.com.ar\/Home\/Index/);
      assert.match(error.message, /investment cookies: absent/);
      assert.doesNotMatch(error.message, /synthetic-secret|sensitive-name|private/);
      return true;
    });
    await session.close();
  }
});


test('login opens Inversiones after the Online Banking landing page before querying holdings', async () => {
  const bank = syntheticBank({bankLanding:true});
  const session = await login(...Object.values(env), {transport:bank.transport});
  await session.query(paths[0]);
  const route = bank.requests.map(({url}) => new URL(url).pathname);
  assert.deepEqual(route, ['/login', '/Users/Login', '/inicio', '/navigation/menulink/6', '/navigation/showexternal/80',
    '/Navigation/SSOEntryPoint', '/Navigation/MenuLink/80', '/inversiones/inicio', paths[0]]);
  await session.close();
});

test('failed investment initialization stops before any holdings request', async () => {
  const bank = syntheticBank({bankLanding:true, rejectInitialization:true});
  await assert.rejects(login(...Object.values(env), {transport:bank.transport}), /Investment session initialization failed/);
  assert.equal(bank.requests.some(({url}) => paths.includes(new URL(url).pathname)), false);
});


test('expired-session landing is reported before querying holdings', async () => {
  const bank = syntheticBank({bankLanding:true, expiredInitialization:true});
  await assert.rejects(login(...Object.values(env), {transport:bank.transport}), /redirected to \/Error\/SesionExpirada/);
  assert.equal(bank.requests.some(({url}) => paths.includes(new URL(url).pathname)), false);
});


test('missing or unsafe SSO forms stop before sending a token', async () => {
  for (const options of [{missingSso:true}, {unsafeSso:true}]) {
    const bank = syntheticBank({bankLanding:true, ...options});
    await assert.rejects(login(...Object.values(env), {transport:bank.transport}), /Investment SSO form missing or unsupported/);
    assert.equal(bank.requests.some(({url}) => new URL(url).pathname === '/Navigation/SSOEntryPoint'), false);
  }
});


test('login does not print page HTML or response bodies', async t => {
  const output = t.mock.method(console, 'log', () => {});
  const bank = syntheticBank({bankLanding:true});
  const session = await login(...Object.values(env), {transport:bank.transport});
  assert.equal(output.mock.callCount(), 0);
  await session.close();
});
