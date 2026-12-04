import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getSafeNextPath } from '../lib/safe-next-path';

const ORIGIN = 'http://localhost:3000';

for (const allowed of ['/workspace', '/review?status=pending', '/dictionary#top', '/login-help']) {
  assert.equal(getSafeNextPath(allowed), allowed, `expected ${allowed} to be kept`);
}

for (const rejected of [
  null,
  undefined,
  '',
  'https://evil.example',
  '//evil.example',
  '/\\evil.example',
  '/\t/evil.example',
  '/\n/evil.example',
  '/login',
  '/login?next=/workspace',
  '/login/',
]) {
  assert.equal(getSafeNextPath(rejected), '/dashboard', `expected ${JSON.stringify(rejected)} to fall back`);
}

// Every accepted value must resolve to the same origin.
for (const candidate of ['/a', '//b', '/\\c', '/\t/d', '/%2F%2Fe', '/.//f']) {
  assert.equal(new URL(getSafeNextPath(candidate), ORIGIN).origin, ORIGIN, `origin escaped for ${JSON.stringify(candidate)}`);
}

const proxySource = readFileSync('proxy.ts', 'utf8');
assert.doesNotMatch(proxySource, /debug\/seed/, 'debug seed route must require admin auth');
assert.match(proxySource, /getSafeNextPath\(request\.nextUrl\.searchParams\.get\('next'\)\)/);

const loginSource = readFileSync('app/login/page.tsx', 'utf8');
assert.match(loginSource, /from '@\/lib\/safe-next-path'/);

console.log('auth guard tests passed');
