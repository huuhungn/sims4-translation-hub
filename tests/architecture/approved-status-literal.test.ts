// SPEC G4 (arch A3): the literal `status: 'approved'` (a write or filter that sets the approved status) may appear
// only in the files listed here, the approval code of today. The list only shrinks: a new file with the literal fails,
// and so does a listed file that no longer has it (drop it from the list). Tests and fixtures are not scanned: they
// seed approved rows on purpose.
import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { readSources } from '../_lib/module-source';

const ROOT = path.join(__dirname, '..', '..');

export const APPROVED_STATUS_LITERAL_ALLOWLIST = [
  'services/suggestions/crud.service.ts',
  'services/workspace/bulk-mutations.service.ts',
  'services/workspace/mutations.service.ts',
];

const SCANNED_DIRS = ['app', 'components', 'contracts', 'db', 'domain', 'hooks', 'lib', 'mcp/sims4-hub-mcp-server/src', 'scripts', 'services', 'types', 'workers'];
const SOURCE_FILE = /\.(?:[cm]?[jt]s|tsx|jsx)$/;
const APPROVED_LITERAL = /\bstatus\s*:\s*['"]approved['"]/;

// Same test-file rules as scripts/run-tests.mjs discoverTests: *.test.* anywhere, plus scripts/test-*.ts.
function isTestFile(rel: string, name: string): boolean {
  return /\.test\.[jt]sx?$/.test(name) || (rel === 'scripts' && /^test-.*\.ts$/.test(name));
}

function walk(rel: string, out: string[]) {
  const abs = path.join(ROOT, rel);
  let entries;
  try {
    entries = readdirSync(abs, { withFileTypes: true });
  } catch {
    return; // a folder that does not exist yet (contracts/ before W6-01)
  }
  for (const entry of entries) {
    const child = `${rel}/${entry.name}`;
    if (entry.isDirectory()) {
      if (!entry.name.startsWith('.') && entry.name !== 'node_modules') walk(child, out);
    } else if (entry.isFile() && SOURCE_FILE.test(entry.name) && !isTestFile(rel, entry.name)) {
      out.push(child);
    }
  }
}

export function filesWithApprovedLiteral(): string[] {
  const files: string[] = [];
  for (const dir of SCANNED_DIRS) walk(dir, files);
  for (const name of readdirSync(ROOT)) {
    if (SOURCE_FILE.test(name) && statSync(path.join(ROOT, name)).isFile()) files.push(name);
  }
  return files.filter((file) => APPROVED_LITERAL.test(readSources(file))).sort();
}

test("status: 'approved' appears only in the allowlisted files", () => {
  assert.deepEqual(filesWithApprovedLiteral(), [...APPROVED_STATUS_LITERAL_ALLOWLIST].sort());
});

test('the literal pattern matches the forms it guards and not other statuses', () => {
  for (const text of ["status: 'approved'", 'status:"approved"', "{ status : 'approved' }"]) {
    assert.equal(APPROVED_LITERAL.test(text), true, text);
  }
  for (const text of ["status: 'approved_warning'", "status: 'human_edited'", "approvalStatus: 'pending'", "reviewStatus: 'approved'"]) {
    assert.equal(APPROVED_LITERAL.test(text), false, text);
  }
});
