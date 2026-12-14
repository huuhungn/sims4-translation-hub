import assert from 'node:assert/strict';
import test from 'node:test';
import realJournal from '../db/migrations/meta/_journal.json';
import {
  DUMP_MAX_AGE_MS,
  REFUSAL_HINT,
  databaseNameFromUrl,
  decideMigrate,
  findFreshFullDump,
  pendingMigrations,
  type DumpFile,
} from '../db/migrate-gate';
import journalCopy from './fixtures/db/journal-copy.json';

const entries = journalCopy.entries;
const tag = (prefix: string) => entries.find((entry) => entry.tag.startsWith(`${prefix}_`))!;
const BACKWARD = ['0014', '0016', '0024', '0025', '0026'];

// W0-06 facts (docs/refactor/audit/database.md, "H1"): live has one __drizzle_migrations row per journal entry,
// created_at equal to the entry's `when`, so the newest created_at is 0036's 1779458400000.
const LIVE_CREATED_AT = entries.map((entry) => entry.when);
const lastOf = (createdAt: number[]) => Math.max(...createdAt);

const NOW = Date.UTC(2026, 11, 14, 12, 0, 0);
const HOUR = 60 * 60 * 1000;
const dump = (name: string, ageMs: number, extra: Partial<DumpFile> = {}): DumpFile => ({
  name,
  mtimeMs: NOW - ageMs,
  hasSha256: true,
  hasSlimFixups: false,
  ...extra,
});
const FRESH_FULL = dump('Sims4Hub_PreMigration_2026-12-14_v1.dump', HOUR);
const ONE_PENDING = [tag('0036')];
const LIVE = { dbName: 'sims4_translation_hub', appliedCount: 37, nowMs: NOW };

test('the journal copy is a prefix of the real journal', () => {
  assert.deepEqual(realJournal.entries.slice(0, entries.length), entries);
  assert.equal(entries.length, 37);
  assert.equal(entries.at(-1)!.when, 1779458400000);
});

test('pending: nothing on the live-shaped created_at set', () => {
  assert.equal(lastOf(LIVE_CREATED_AT), 1779458400000);
  assert.deepEqual(pendingMigrations(entries, lastOf(LIVE_CREATED_AT)), []);
});

test('pending: the right tail on a shorter set', () => {
  const applied = LIVE_CREATED_AT.slice(0, 34); // through 0033
  assert.deepEqual(
    pendingMigrations(entries, lastOf(applied)).map((entry) => entry.tag),
    [tag('0034').tag, tag('0035').tag, tag('0036').tag],
  );
});

test('pending: backward entries are never pending once a later entry is applied, as the migrator treats them', () => {
  for (const prefix of BACKWARD) {
    const index = entries.indexOf(tag(prefix));
    const maxBefore = lastOf(entries.slice(0, index).map((entry) => entry.when));
    assert.ok(tag(prefix).when <= maxBefore, `${prefix} is backward in the journal copy`);
    // Applied through the entry just before it: the backward entry is skipped, the next forward ones are pending.
    const pending = pendingMigrations(entries, maxBefore).map((entry) => entry.tag);
    assert.ok(!pending.includes(tag(prefix).tag), `${prefix} must not be pending`);
  }
  const live = pendingMigrations(entries, lastOf(LIVE_CREATED_AT));
  for (const prefix of BACKWARD) assert.ok(!live.includes(tag(prefix)));
});

test('pending: every entry when the migrations table is absent or empty', () => {
  assert.equal(pendingMigrations(entries, null).length, entries.length);
});

test('database name is parsed from DATABASE_URL', () => {
  assert.equal(databaseNameFromUrl('postgres://u:p@127.0.0.1:55432/sims4_hub_test'), 'sims4_hub_test');
  assert.equal(databaseNameFromUrl('postgresql://u:p@db:5432/sims4_translation_hub?sslmode=disable'), 'sims4_translation_hub');
  // postgres.js accepts multi-host URLs; WHATWG URL rejects them (and its error would print the password).
  assert.equal(databaseNameFromUrl('postgres://u:pw@h1:5432,h2:5432/sims4_translation_hub'), 'sims4_translation_hub');
  assert.equal(databaseNameFromUrl('postgres://u:pw@h1:5432,h2:5432/sims4_hub_test#x'), 'sims4_hub_test');
  assert.equal(databaseNameFromUrl('postgres://u:pw@h1:5432'), '');
});

test('nothing pending: up to date, whatever the target', () => {
  assert.deepEqual(decideMigrate({ ...LIVE, pending: [], dumps: [] }), { kind: 'up-to-date' });
});

test('_scratch and _test databases migrate without a dump', () => {
  for (const dbName of ['sims4_hub_scratch', 'sims4_hub_test']) {
    assert.equal(decideMigrate({ ...LIVE, dbName, pending: ONE_PENDING, dumps: [] }).kind, 'allow');
  }
  // A name that only contains the suffix elsewhere is not exempt.
  assert.equal(decideMigrate({ ...LIVE, dbName: 'sims4_test_hub', pending: ONE_PENDING, dumps: [] }).kind, 'refuse');
});

test('a fresh database (empty migrations table) migrates without a dump', () => {
  assert.equal(
    decideMigrate({ ...LIVE, appliedCount: 0, pending: pendingMigrations(entries, null), dumps: [] }).kind,
    'allow',
  );
});

test('live name with pending migrations: refused without a fresh verified full dump', () => {
  const cases: Record<string, DumpFile[]> = {
    'no dump': [],
    'stale dump': [dump('Sims4Hub_PreMigration_2026-12-13_v1.dump', DUMP_MAX_AGE_MS + HOUR)],
    'slim dump': [
      dump('Sims4Hub_PreMigrationSlim_2026-12-14_v1.dump', HOUR),
      dump('Sims4Hub_PreMigration_2026-12-14_v2.dump', HOUR, { hasSlimFixups: true }),
    ],
    'dump without .sha256': [dump('Sims4Hub_PreMigration_2026-12-14_v1.dump', HOUR, { hasSha256: false })],
    'other purpose': [dump('Sims4Hub_DbBackup_2026-12-14_v1.dump', HOUR), dump('Sims4Hub_RefactorBase_2026-12-14_v1.dump', HOUR)],
  };
  for (const [label, dumps] of Object.entries(cases)) {
    const decision = decideMigrate({ ...LIVE, pending: ONE_PENDING, dumps });
    assert.equal(decision.kind, 'refuse', label);
    assert.ok(decision.kind === 'refuse' && decision.reason.includes(REFUSAL_HINT), label);
  }
});

test('live name with pending migrations: allowed with a fresh verified full dump', () => {
  assert.equal(decideMigrate({ ...LIVE, pending: ONE_PENDING, dumps: [FRESH_FULL] }).kind, 'allow');
  const preDeploy = dump('Sims4Hub_PreDeploy_2026-12-14_v3.dump', DUMP_MAX_AGE_MS - HOUR);
  assert.equal(findFreshFullDump([preDeploy], NOW), preDeploy);
  // A dump dated in the future (clock skew or a touched file) does not count.
  assert.equal(findFreshFullDump([dump('Sims4Hub_PreDeploy_2026-12-15_v1.dump', -HOUR)], NOW), undefined);
});
