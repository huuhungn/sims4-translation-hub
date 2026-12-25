import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readModuleSource } from '../tests/_lib/module-source';
import { getSafeNextPath } from '../lib/safe-next-path';

const ORIGIN = 'http://localhost:3000';

for (const allowed of ['/workspace', '/review?status=pending', '/dictionary#top', '/login-help', '/a?x=//i#//j']) {
  assert.equal(getSafeNextPath(allowed), allowed, `expected ${allowed} to be kept`);
}
assert.equal(getSafeNextPath('/workspace/./review'), '/workspace/review');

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
  // Dot segments normalize to "//host"; Next strips the origin from same-host redirects,
  // which would leave a protocol-relative Location header.
  '/..//evil.example',
  '/.//evil.example',
  '/%2e%2e//evil.example',
  '/a/..//evil.example',
  '/workspace/../login',
]) {
  assert.equal(getSafeNextPath(rejected), '/dashboard', `expected ${JSON.stringify(rejected)} to fall back`);
}

// Every result stays same-origin even when used as a bare Location path.
for (const candidate of ['/a', '//b', '/\\c', '/\t/d', '/%2F%2Fe', '/.//f', '/../..//g', '/x/%2e%2e/%2e%2e//h']) {
  const safe = getSafeNextPath(candidate);
  assert.ok(safe.startsWith('/') && !safe.startsWith('//') && !safe.startsWith('/\\'), `unsafe path for ${JSON.stringify(candidate)}: ${safe}`);
  assert.equal(new URL(safe, ORIGIN).origin, ORIGIN, `origin escaped for ${JSON.stringify(candidate)}`);
}

const proxySource = readModuleSource('proxy.ts');
assert.doesNotMatch(proxySource, /debug\/seed/, 'debug seed route must require admin auth');
assert.match(proxySource, /getSafeNextPath\(request\.nextUrl\.searchParams\.get\('next'\)\)/);

const seedSource = readModuleSource('app/api/debug/seed/route.ts');
assert.doesNotMatch(seedSource, /export async function GET/, 'seed must not change data on GET');

// W8-07: a GET to this route, so any link, started or stopped the embedding job.
for (const route of ['app/api/etl/embed/route.ts']) {
  assert.ok(!existsSync(route), `${route} was removed on purpose`);
}

const loginSource = readModuleSource('app/login/page.tsx');
assert.match(loginSource, /from '@\/lib\/safe-next-path'/);

console.log('auth guard tests passed');
