// Behavioural test of proxy.ts auth (Next 16 proxy convention, next/experimental/testing/server helpers).
// The app/api folder list is read at runtime, so a new API folder is covered without editing this file.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { getRedirectUrl, unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import { ADMIN_SESSION_COOKIE_NAME, createAdminSessionToken } from '../lib/admin-session';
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

async function sessionCookie(): Promise<string> {
  return `${ADMIN_SESSION_COOKIE_NAME}=${await createAdminSessionToken({ remember: false })}`;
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

test('a forged or unsigned session cookie does not pass', async () => {
  const response = await proxy(request('/api/workspace/strings', `${ADMIN_SESSION_COOKIE_NAME}=forged.token`));
  assert.equal(response.status, 401);
});

test('a wrong or empty Basic password does not pass', async () => {
  for (const credentials of ['admin:wrong', 'admin:']) {
    const response = await proxy(
      new NextRequest(`${ORIGIN}/api/workspace/probe`, { headers: { authorization: `Basic ${btoa(credentials)}` } })
    );
    assert.equal(response.status, 401, credentials);
  }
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

test('config.matcher runs the proxy on API and page paths, not on static assets', () => {
  assert.equal(unstable_doesMiddlewareMatch({ config, url: '/api/x' }), true);
  for (const folder of apiFolders()) {
    assert.equal(unstable_doesMiddlewareMatch({ config, url: `/api/${folder}/probe` }), true, folder);
  }
  assert.equal(unstable_doesMiddlewareMatch({ config, url: '/workspace' }), true);
  assert.equal(unstable_doesMiddlewareMatch({ config, url: '/_next/static/chunk.js' }), false);
});
