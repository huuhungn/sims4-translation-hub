// Behavioural test of proxy.ts auth (Next 16 proxy convention, next/experimental/testing/server helpers).
// The app/api folder list is read at runtime, so a new API folder is covered without editing this file.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto, { createHmac } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import test, { type TestContext } from 'node:test';
import { NextRequest } from 'next/server';
import { getRedirectUrl, unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import { GET as me } from '../app/api/auth/me/route';
import { POST as login } from '../app/api/auth/login/route';
import {
  ADMIN_REMEMBER_MAX_AGE_SECONDS,
  ADMIN_SESSION_COOKIE_NAME,
  createAdminSessionToken,
  FAILED_PASSWORD_WINDOW_MS,
  MAX_FAILED_PASSWORDS,
} from '../lib/admin-session';
import { config, proxy } from '../proxy';

const ORIGIN = 'http://hub.test';

function apiFolders(): string[] {
  return readdirSync('app/api', { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

function request(pathname: string, cookie?: string): NextRequest {
  return new NextRequest(`${ORIGIN}${pathname}`, cookie ? { headers: { cookie } } : undefined);
}

function passesThrough(response: Response): boolean {
  return response.headers.get('x-middleware-next') === '1';
}

function basicRequest(credentials: string): NextRequest {
  return new NextRequest(`${ORIGIN}/api/workspace/probe`, { headers: { authorization: `Basic ${btoa(credentials)}` } });
}

async function sessionCookie(remember = false): Promise<string> {
  return `${ADMIN_SESSION_COOKIE_NAME}=${await createAdminSessionToken({ remember })}`;
}

function signedCookie(exp: number | null, secret: string): string {
  const claims = { sub: 'admin', role: 'super-admin', iat: 1, exp, remember: false };
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${ADMIN_SESSION_COOKIE_NAME}=${payload}.${createHmac('sha256', secret).update(payload).digest('base64url')}`;
}

async function statusWith(cookie: string): Promise<number> {
  return (await proxy(request('/api/workspace/probe', cookie))).status;
}

test('app/api has the folders this test walks, auth included', () => {
  const folders = apiFolders();
  assert.ok(folders.length > 1, 'expected several app/api folders');
  assert.ok(folders.includes('auth'));
});

test('every non-auth app/api folder answers 401 without a session', async () => {
  for (const folder of apiFolders().filter((name) => name !== 'auth')) {
    const response = await proxy(request(`/api/${folder}/probe`));
    assert.equal(response.status, 401, `/api/${folder} must require auth`);
    assert.equal(passesThrough(response), false);
    const body = (await response.json()) as { success: boolean; error: { code: string } };
    assert.equal(body.success, false);
    assert.equal(body.error.code, 'UNAUTHORIZED');
  }
});

test('only the exact health path is open without a session', async () => {
  assert.ok(passesThrough(await proxy(request('/api/health'))));
  assert.equal((await proxy(request('/api/healthy'))).status, 401);
});

test('a forged or unsigned session cookie does not pass', async () => {
  const response = await proxy(request('/api/workspace/strings', `${ADMIN_SESSION_COOKIE_NAME}=forged.token`));
  assert.equal(response.status, 401);
});

test('a wrong or empty Basic password does not pass', async () => {
  for (const credentials of ['admin:wrong', 'admin:']) {
    assert.equal((await proxy(basicRequest(credentials))).status, 401, credentials);
  }
});

function setAdminPassword(t: TestContext, password: string): void {
  const previous = process.env.ADMIN_PASSWORD;
  t.after(() => {
    if (previous === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = previous;
  });
  process.env.ADMIN_PASSWORD = password;
}

function loginWith(password: string, username = 'admin', contentType = 'application/json'): Promise<Response> {
  return login(
    new NextRequest(`${ORIGIN}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': contentType },
      body: JSON.stringify({ username, password }),
    })
  );
}

test('only the admin user with the exact password signs in', async (t) => {
  setAdminPassword(t, 'right');
  assert.equal((await loginWith('right')).status, 200);
  assert.ok(passesThrough(await proxy(basicRequest('admin:right'))));
  assert.equal((await loginWith('right', 'root')).status, 401);
  assert.equal((await loginWith('right ')).status, 401);
  process.env.ADMIN_PASSWORD = '';
  assert.equal((await loginWith('')).status, 401, 'an empty ADMIN_PASSWORD never signs in');
});

// Until W8-06b every request was one more free guess, on the login route and on Basic auth.
test('different wrong passwords throttle login and Basic auth together until the window ends', async (t) => {
  // Starts one window after the real clock, so the failures of the tests above no longer count.
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + FAILED_PASSWORD_WINDOW_MS });
  setAdminPassword(t, 'right');
  const cookie = await sessionCookie();

  for (let index = 0; index < MAX_FAILED_PASSWORDS * 2; index += 1) {
    assert.equal((await loginWith('stale')).status, 401, 'one repeated wrong password counts once');
  }
  for (let index = 2; index < MAX_FAILED_PASSWORDS; index += 1) {
    const response = index % 2 ? await loginWith(`guess-${index}`) : await proxy(basicRequest(`admin:guess-${index}`));
    assert.equal(response.status, 401);
  }
  assert.ok(passesThrough(await proxy(basicRequest('admin:right'))), 'below the limit the right password passes');
  await loginWith('last guess');

  for (const response of [await loginWith('right'), await proxy(basicRequest('admin:right'))]) {
    assert.equal(response.status, 429);
    assert.equal(response.headers.get('retry-after'), String(FAILED_PASSWORD_WINDOW_MS / 1000));
    const body = (await response.json()) as { success: boolean; error: { code: string } };
    assert.equal(body.success, false);
    assert.equal(body.error.code, 'TOO_MANY_ATTEMPTS');
  }
  const whoami = (await (await me(basicRequest('admin:right'))).json()) as { data: { authenticated: boolean } };
  assert.equal(whoami.data.authenticated, false, '/api/auth/me is no way around the throttle');
  assert.equal(await statusWith(cookie), 200, 'a signed-in browser keeps working');
  assert.equal((await proxy(request('/api/workspace/probe'))).status, 401, 'no credentials still means 401');

  t.mock.timers.tick(FAILED_PASSWORD_WINDOW_MS);
  assert.equal((await loginWith('right')).status, 200);
  assert.ok(passesThrough(await proxy(basicRequest('admin:right'))));
});

// These are the content types a page on another site can send without a CORS preflight.
test('cross-site form and text posts are refused and never throttle sign-in', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + FAILED_PASSWORD_WINDOW_MS * 3 });
  setAdminPassword(t, 'right');
  for (const contentType of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data']) {
    for (let index = 0; index < MAX_FAILED_PASSWORDS; index += 1) {
      assert.equal((await loginWith(`${contentType} ${index}`, 'admin', contentType)).status, 415);
    }
  }
  assert.equal((await loginWith('right', 'admin', 'application/json; charset=utf-8')).status, 200);
});

test('secrets are compared with timingSafeEqual', async (t) => {
  setAdminPassword(t, 'right');
  const cookie = await sessionCookie();
  const compare = t.mock.method(crypto, 'timingSafeEqual');
  syncBuiltinESMExports();
  t.after(() => {
    compare.mock.restore();
    syncBuiltinESMExports();
  });
  assert.equal(await statusWith(cookie), 200);
  assert.equal(compare.mock.callCount(), 1, 'session signature');
  assert.ok(passesThrough(await proxy(basicRequest('admin:right'))));
  assert.equal(compare.mock.callCount(), 2, 'password');
});

test('/api/auth/login passes through without a session', async () => {
  const response = await proxy(request('/api/auth/login'));
  assert.ok(passesThrough(response));
  assert.notEqual(response.status, 401);
});

test('a page path without a session redirects to /login with next', async () => {
  const response = await proxy(request('/workspace?file=abc'));
  const location = getRedirectUrl(response);
  assert.ok(location, 'expected a redirect');
  const url = new URL(location);
  assert.equal(url.pathname, '/login');
  assert.equal(url.searchParams.get('next'), '/workspace?file=abc');
});

test('/login without a session is served', async () => {
  assert.ok(passesThrough(await proxy(request('/login'))));
});

test('a valid session passes API and page paths', async () => {
  const cookie = await sessionCookie();
  for (const folder of apiFolders()) {
    assert.ok(passesThrough(await proxy(request(`/api/${folder}/probe`, cookie))), `/api/${folder} with session`);
  }
  assert.ok(passesThrough(await proxy(request('/workspace', cookie))));
});

test('every session expires on the server: 12 hours, or 30 days with remember', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  for (const [remember, seconds] of [[false, 12 * 60 * 60], [true, ADMIN_REMEMBER_MAX_AGE_SECONDS]] as const) {
    const cookie = await sessionCookie(remember);
    t.mock.timers.tick(seconds * 1000);
    assert.equal(await statusWith(cookie), 200, `remember=${remember} before expiry`);
    t.mock.timers.tick(1000);
    assert.equal(await statusWith(cookie), 401, `remember=${remember} after expiry`);
    assert.ok(getRedirectUrl(await proxy(request('/workspace', cookie))), 'an expired session goes to /login');
  }
});

// Until W8-06a a session without "remember" was signed with exp null and stayed valid forever.
test('a correctly signed token without an expiry does not pass', async () => {
  const secret = process.env.ADMIN_SESSION_SECRET!;
  assert.equal(await statusWith(signedCookie(Math.floor(Date.now() / 1000) + 60, secret)), 200);
  assert.equal(await statusWith(signedCookie(null, secret)), 401);
});

// Until W8-06a the signing key fell back to ADMIN_PASSWORD, then to a constant in the source.
test('without a long enough ADMIN_SESSION_SECRET no token is issued or accepted', async (t) => {
  const { ADMIN_SESSION_SECRET: secret } = process.env;
  t.after(() => {
    process.env.ADMIN_SESSION_SECRET = secret;
    delete process.env.ADMIN_PASSWORD;
  });
  const exp = Math.floor(Date.now() / 1000) + 60;
  process.env.ADMIN_PASSWORD = 'a-password-that-is-longer-than-32-characters';
  for (const value of ['', 'x'.repeat(31)]) {
    process.env.ADMIN_SESSION_SECRET = value;
    await assert.rejects(createAdminSessionToken({ remember: false }), /ADMIN_SESSION_SECRET/);
    for (const key of [process.env.ADMIN_PASSWORD, 'dev-only-admin-session-secret', value || 'unset']) {
      assert.equal(await statusWith(signedCookie(exp, key)), 401);
    }
  }
});

test('the web server does not start without a long enough ADMIN_SESSION_SECRET', () => {
  const start = (ADMIN_SESSION_SECRET: string) =>
    spawnSync(process.execPath, ['--import', 'tsx', '-e', "require('./instrumentation.ts').register()"], {
      encoding: 'utf8',
      env: {
        ...process.env,
        NODE_ENV: 'production',
        NEXT_RUNTIME: 'nodejs',
        SKIP_ENV_VALIDATION: '',
        npm_lifecycle_event: '',
        ADMIN_PASSWORD: 'startup-test',
        ADMIN_SESSION_SECRET,
      },
    });
  for (const value of ['', 'x'.repeat(31)]) {
    const run = start(value);
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /ADMIN_SESSION_SECRET/);
  }
  const valid = start('x'.repeat(32));
  assert.equal(valid.status, 0, valid.stderr);
});

test('config.matcher runs the proxy on API and page paths, not on static assets', () => {
  assert.equal(unstable_doesMiddlewareMatch({ config, url: '/api/x' }), true);
  for (const folder of apiFolders()) {
    assert.equal(unstable_doesMiddlewareMatch({ config, url: `/api/${folder}/probe` }), true, folder);
  }
  assert.equal(unstable_doesMiddlewareMatch({ config, url: '/workspace' }), true);
  assert.equal(unstable_doesMiddlewareMatch({ config, url: '/_next/static/chunk.js' }), false);
});
