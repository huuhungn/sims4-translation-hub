// The layer boundary rules of eslint.config.mjs (dependency rules 1-7 of docs/refactor/AUDIT-SUMMARY.md, W6-04):
// boundary-allowlist.json must state exactly today's violations, and each rule must refuse a new one.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ESLint, type Linter } from 'eslint';

const ROOT = path.join(__dirname, '..', '..');
const ALLOWLIST: Record<string, number> = JSON.parse(readFileSync(path.join(__dirname, 'boundary-allowlist.json'), 'utf8'));
const BOUNDARY_RULES = ['no-restricted-imports', 'no-restricted-syntax'];

// Only the boundary rules run, so the test stays fast; CI's `npx eslint .` runs all of them.
// Comments are ignored, so an eslint-disable comment cannot hide a violation from the count below.
const eslint = new ESLint({
  cwd: ROOT,
  ruleFilter: ({ ruleId }) => BOUNDARY_RULES.includes(ruleId),
  overrideConfig: { linterOptions: { noInlineConfig: true } },
});

const isBoundary = (message: Linter.LintMessage) => BOUNDARY_RULES.includes(message.ruleId ?? '');

async function severities(file: string, code: string): Promise<number[]> {
  const [result] = await eslint.lintText(code, { filePath: path.join(ROOT, file) });
  assert.ok(!result.messages.some((message) => message.fatal), `${file}: ${code} does not parse`);
  return result.messages.filter(isBoundary).map((message) => message.severity);
}

test('the allowlist states exactly the violations in the repo, as warnings', async () => {
  const actual: Record<string, number> = {};
  for (const result of await eslint.lintFiles('.')) {
    const file = path.relative(ROOT, result.filePath).split(path.sep).join('/');
    const found = result.messages.filter(isBoundary);
    if (found.length === 0) continue;
    assert.ok(found.every((message) => message.severity === 1), `${file}: a new violation, or a listed file that gets an error`);
    actual[file] = found.length;
  }
  assert.deepEqual(actual, ALLOWLIST, 'Lower or remove the entry of a file you cleaned; never raise or add one.');
});

const REFUSED: [string, string][] = [
  ['domain/text/new.ts', "import { db } from '@/db';"],
  ['domain/text/new.ts', "import { x } from '../../lib/x';"],
  ['domain/text/new.ts', "import type { x } from '@/lib/x';"],
  ['domain/text/new.ts', "import { readFileSync } from 'node:fs';"],
  ['domain/text/new.ts', "import { x } from '@/types';"],
  ['domain/text/new.ts', "import { XMLParser } from 'fast-xml-parser';"],
  ['domain/stbl/xml-codec.ts', "import { sql } from 'drizzle-orm';"],
  ['contracts/new.ts', "import type { x } from '@/services/x';"],
  ['contracts/new.ts', "import { x } from '@/domain/x';"],
  ['lib/new.ts', "import { x } from '@/services/x';"],
  ['lib/new.ts', "// eslint-disable-next-line no-restricted-imports\nimport { x } from '@/services/x';"],
  ['lib/new.ts', "export { x } from '../components/x';"],
  ['db/new.ts', "import { x } from '@/app/x';"],
  ['services/new.ts', "import { NextResponse } from 'next/server';"],
  ['services/deep/new.ts', "import { x } from '../../hooks/x';"],
  ['services/new.ts', "import { x } from '@/scripts/ops/x';"],
  ['workers/new.ts', "import { x } from '@/components/x';"],
  ['workers/new.ts', "await import('../scripts/x');"],
  ['app/api/new/route.ts', "import { db } from '@/db';"],
  ['app/api/new/[id]/route.ts', "import type { x } from '@/db/schema';"],
  ['app/api/new/route.ts', "import { eq } from 'drizzle-orm';"],
  ['app/api/new/route.ts', "await import('@/db');"],
  ['app/api/new/route.ts', 'await import(`@/db`);'],
  ['app/new/page.tsx', "import { x } from '@/services/x';"],
  ['app/workspace/page.tsx', "import { x } from '@/services/x';"], // a client page
  ['app/workspace/page.tsx', "import { eq } from 'drizzle-orm';"],
  ['app/workspace/_lib/new.ts', "import { ok } from '../../api/_lib/api-response';"],
  ['app/error.tsx', "import { ok } from './api/_lib/api-response';"],
  ['app/error.tsx', "await import('./api/_lib/api-response');"],
  ['app/page.tsx', "import { db } from '@/db';"], // a server page
  ['app/page.tsx', "import { ok } from '@/app/api/_lib/api-response';"],
  ['app/page.tsx', "import { ok } from './api/_lib/api-response';"],
  ['app/packs/page.tsx', "import { ok } from '../api/_lib/api-response';"],
  ['app/packs/page.tsx', "import { eq } from 'drizzle-orm';"],
  ['app/packs/page.tsx', "import { x } from '@/scripts/ops/x';"],
  ['components/new.tsx', "import { ok } from '@/app/api/_lib/api-response';"],
  ['components/new.tsx', "import { env } from '@/lib/env';"],
  ['hooks/new.ts', "import { x } from '../db/schema';"],
  ['run-worker.ts', "import './scripts/x';"],
];

test('each rule refuses a new violation with an error', async () => {
  for (const [file, code] of REFUSED) assert.deepEqual(await severities(file, code), [2], `${file}: ${code}`);
});

const ALLOWED: [string, string][] = [
  ['domain/text/new.ts', "import { z } from 'zod'; import { gunzipSync } from 'node:zlib'; import { x } from '../stbl/x';"],
  ['domain/text/new.ts', "import type { x } from '@/types'; import type { y } from '@/contracts/y';"],
  ['domain/stbl/xml-codec.ts', "import { XMLParser } from 'fast-xml-parser';"],
  ['contracts/new.ts', "import type { x } from '@/domain/x'; import type { y } from '@/types'; import { z } from './z';"],
  ['services/new.ts', "import { db } from '@/db'; import { x } from '@/lib/env'; import { y } from './y';"],
  ['app/api/new/route.ts', "import { x } from '@/services/x'; import { y } from '@/lib/env';"],
  ['app/packs/page.tsx', "import { x } from '@/services/x'; import type { y } from '@/db/schema';"], // a server page
  ['components/new.tsx', "import type { x } from '@/services/x'; import { cn } from '@/lib/utils';"],
  ['scripts/new.ts', "import { db } from '../db'; import { x } from './ops/x';"],
  ['tests/new.test.ts', "import { x } from '../scripts/x';"],
];

test('the allowed directions stay allowed', async () => {
  for (const [file, code] of ALLOWED) assert.deepEqual(await severities(file, code), [], `${file}: ${code}`);
});

test('every server-only lib module named in the config exists', async () => {
  const { SERVER_ONLY_LIB } = await import('../../eslint.config.mjs');
  for (const name of SERVER_ONLY_LIB) {
    assert.ok(existsSync(path.join(ROOT, 'lib', name)) || existsSync(path.join(ROOT, 'lib', `${name}.ts`)), `lib/${name}`);
  }
});
