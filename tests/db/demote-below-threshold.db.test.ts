// scripts/ops/demote-below-threshold.ts (W11-06) on seeded rows. The auto-approvals are made by the real write path
// (`finalizeWorkspaceOptionEvaluations`), so a change of the marker it leaves breaks this test and not only the script.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { asc, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { auditLog, semanticTranslationMemory, translations, translationSuggestions, translationVersions } from '@/db/schema';
import { approveTranslationSuggestion, createTranslationSuggestion, finalizeWorkspaceOptionEvaluations } from '@/services/translation-suggestions.service';
import { approveWorkspaceString, autosaveWorkspaceString } from '@/services/workspace.service';
import { allQueues, registerTestDatabaseHooks } from './harness';
import { recordQueuedJobs } from './queue-recorder';
import { seedTranslations } from './seed';

registerTestDatabaseHooks();
// The runner sets SKIP_ENV_VALIDATION, so the schema default is not applied.
process.env.AUTO_APPROVE_MIN_SCORE_PERCENT ??= '95';

const ROOT = path.join(__dirname, '..', '..');
const TSX_CLI = path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const SCRIPT = path.join(ROOT, 'scripts', 'ops', 'demote-below-threshold.ts');
const DIR = realpathSync.native(mkdtempSync(path.join(tmpdir(), 's4hub-demote-')));
after(() => rmSync(DIR, { recursive: true, force: true }));

type Output = { mode: string; counts: Record<string, number>; selectedIds: number[]; result: Record<string, number[]> | null; reportPath: string };

/** A child process in a folder without `.env`; it gets the TEST targets of the runner. */
async function run(...argv: string[]) {
  return await runWithRedis(process.env.REDIS_URL, ...argv);
}

async function runWithRedis(redisUrl: string | undefined, ...argv: string[]): Promise<{ code: unknown; stderr: string; output: Output | null }> {
  const env = { ...process.env, REDIS_URL: redisUrl, TSX_TSCONFIG_PATH: path.join(ROOT, 'tsconfig.json'), DOTENV_CONFIG_QUIET: 'true' };
  return await new Promise((resolve) => {
    execFile(process.execPath, [TSX_CLI, SCRIPT, ...argv], { cwd: DIR, env }, (error, stdout, stderr) =>
      resolve({ code: error ? error.code : 0, stderr, output: stdout.trim() ? (JSON.parse(stdout) as Output) : null }));
  });
}

function readReport(output: Output) {
  return JSON.parse(readFileSync(path.join(DIR, output.reportPath), 'utf8')) as { selected: Array<Record<string, unknown>>; result?: Output['result'] };
}

function writeBackup(name: string, { ageMinutes = 0, sha256 }: { ageMinutes?: number; sha256?: string } = {}): string {
  const file = path.join(DIR, name);
  writeFileSync(file, 'dump');
  writeFileSync(`${file}.sha256`, `${sha256 ?? createHash('sha256').update('dump').digest('hex')}  ${name}\n`);
  const time = new Date(Date.now() - ageMinutes * 60_000);
  utimesSync(file, time, time);
  return file;
}

/** Returns once the script waits at its UPDATE for the row lock that the test holds. */
async function waitForBlockedUpdate(): Promise<void> {
  const deadline = Date.now() + 60_000;
  for (let waiting = 0; waiting === 0; ) {
    assert.ok(Date.now() < deadline, 'the script never reached its UPDATE');
    await new Promise((resolve) => setTimeout(resolve, 50));
    const [row] = await db.execute<{ n: number }>(sql`select count(*)::int as n from pg_locks where not granted`);
    waiting = row.n;
  }
}

async function protectedTables() {
  return {
    translations: await db.select().from(translations).orderBy(asc(translations.id)),
    versions: await db.select().from(translationVersions).orderBy(asc(translationVersions.id)),
    suggestions: await db.select().from(translationSuggestions).orderBy(asc(translationSuggestions.id)),
    memory: await db.select().from(semanticTranslationMemory).orderBy(asc(semanticTranslationMemory.id)),
    audit: await db.$count(auditLog),
  };
}

/** Scores the row's only option and finalizes it, the way the evaluation worker does. */
async function evaluate(translationId: number, optionId: string, score: number, forceApprove: boolean): Promise<void> {
  await db.update(translations).set({
    candidateScores: [{
      id: optionId, text: 'Chào buổi sáng', score: 10, scorePercent: score, absoluteScore: score,
      scoreStatus: 'scored', reasoning: 'Good.', rank: 1, languageStatus: 'vietnamese', formatStatus: 'pass', riskFlags: [],
    }],
  }).where(eq(translations.id, translationId));
  const result = await finalizeWorkspaceOptionEvaluations({ translationId, evaluatedBy: 'system', autoApprove: true, forceApprove });
  assert.equal(result.approvalStatus, 'approved', result.blockedReason ?? '');
}

async function seedAutoApproved(score: number, forceApprove = false): Promise<number> {
  const [row] = await seedTranslations([{ status: 'pending', englishText: 'Good morning', vietnameseText: '' }]);
  const { suggestion } = await createTranslationSuggestion({
    translationId: row.id, suggestedText: 'Chào buổi sáng', source: 'ai', createdBy: 'system',
  });
  await evaluate(row.id, `SUG-${suggestion.id}`, score, forceApprove);
  return row.id;
}

async function seedAll() {
  const below = await seedAutoApproved(96);
  const atThreshold = await seedAutoApproved(98);
  const approveBest = await seedAutoApproved(96, true);
  // Approve-best right after a strict approval: the strict finalize row is still in the time window.
  const bestAfterStrict = await seedAutoApproved(96);
  const [version] = await db.select().from(translationVersions).where(eq(translationVersions.translationId, bestAfterStrict));
  await evaluate(bestAfterStrict, `HIST-${version.id}`, 96, true);

  const editedLater = await seedAutoApproved(96);
  await autosaveWorkspaceString(editedLater, 'Buổi sáng tốt lành', 'reviewer');
  await approveWorkspaceString(editedLater, 'reviewer');
  const editedDraft = await seedAutoApproved(96);
  await db.update(translations).set({ status: 'human_edited' }).where(eq(translations.id, editedDraft));

  const noScore = await seedAutoApproved(96);
  await db.update(translations).set({ candidateScores: [] }).where(eq(translations.id, noScore));

  // The row and its versions are as the machine left them, but a person acted on it afterwards.
  const reviewedLater = await seedAutoApproved(96);
  await db.insert(auditLog).values({ action: 'workspace.lint_dismissed', entityType: 'translations', entityId: reviewedLater, performedBy: 'reviewer' });

  const [byPerson] = await seedTranslations([{ status: 'pending', vietnameseText: '' }]);
  const { suggestion } = await createTranslationSuggestion({
    translationId: byPerson.id, suggestedText: 'Chào buổi sáng', source: 'ai', createdBy: 'system',
  });
  await approveTranslationSuggestion({ suggestionId: suggestion.id, approvedBy: 'reviewer', explicit: true });

  for (const queue of allQueues()) await queue.obliterate({ force: true });
  return { below, atThreshold, approveBest, bestAfterStrict, editedLater, editedDraft, noScore, reviewedLater, byPerson: byPerson.id };
}

const COUNTS = { selected: 1, at_or_above: 1, no_score: 1, excluded_person: 3, excluded_not_strict: 2, excluded_status: 1 };

test('a strict auto-approval and an approve-best run differ only in the finalize audit row', async () => {
  const marks = async (id: number) => {
    const [version] = await db.select().from(translationVersions).where(eq(translationVersions.translationId, id));
    const audits = await db.select().from(auditLog).orderBy(asc(auditLog.id));
    const approval = audits.find((row) => row.action === 'translation.suggestion_approved' && row.details?.translationId === id)!;
    const finalized = audits.find((row) => row.action === 'translation.option_evaluation_finalized' && row.entityId === id)!;
    assert.ok(finalized.createdAt <= approval.createdAt, 'the finalize row carries the time before the approval');
    return {
      version: [version.version, version.editSource, version.editedBy],
      approval: [approval.performedBy, approval.details?.version],
      finalized: [finalized.performedBy, finalized.entityType, finalized.details?.autoApprove, finalized.details?.approvalMode],
    };
  };
  const same = { version: [2, 'approve_suggestion', 'system'], approval: ['system', 2] };
  assert.deepEqual(await marks(await seedAutoApproved(96)), { ...same, finalized: ['system', 'translations', true, 'strict_auto'] });
  assert.deepEqual(await marks(await seedAutoApproved(96, true)), { ...same, finalized: ['system', 'translations', true, 'explicit_best'] });
});

test('a dry run is the default: it reports the row below the threshold and writes nothing', async () => {
  const ids = await seedAll();
  const before = await protectedTables();
  for (const flags of [[], ['--dry-run']]) {
    const { code, stderr, output } = await run('--min-score', '97', ...flags);
    assert.equal(code, 0, stderr);
    assert.equal(output?.mode, 'dry-run');
    assert.deepEqual(output.counts, COUNTS);
    assert.deepEqual(output.selectedIds, [ids.below]);
    assert.deepEqual(readReport(output).selected.map(({ id, version, score }) => ({ id, version, score })), [{ id: ids.below, version: 2, score: 96 }]);
  }
  assert.deepEqual(await protectedTables(), before);
  assert.deepEqual(await recordQueuedJobs(), []);
});

test('--apply demotes only the selected row, keeps its text and records why; a second run changes nothing', async () => {
  const ids = await seedAll();
  const before = await protectedTables();
  const backup = writeBackup('Sims4Hub_BeforeDemotion_2026-12-31_v1.dump');
  const argv = ['--min-score', '97', '--apply', '--actor', 'owner', '--backup', backup];

  const first = await run(...argv);
  assert.equal(first.code, 0, first.stderr);
  assert.deepEqual(first.output?.counts, COUNTS);
  assert.deepEqual(first.output?.result, { demoted: [ids.below], changedMeanwhile: [], removalRetried: [], semanticRemovalFailed: [] });

  const now = await protectedTables();
  const old = before.translations.find((row) => row.id === ids.below)!;
  const demoted = now.translations.find((row) => row.id === ids.below)!;
  assert.deepEqual(demoted, {
    ...old, status: 'needs_review', version: old.version + 1,
    lastEditedBy: 'owner', lastEditedAt: demoted.lastEditedAt, updatedAt: demoted.updatedAt,
  });
  const others = (rows: typeof now.translations) => rows.filter((row) => row.id !== ids.below);
  assert.deepEqual(others(now.translations), others(before.translations));

  assert.deepEqual(now.versions.slice(0, -1), before.versions);
  const version = now.versions.at(-1)!;
  assert.deepEqual(
    [version.translationId, version.version, version.vietnameseText, version.editedBy, version.editSource],
    [ids.below, old.version + 1, old.vietnameseText, 'owner', 'auto_approve_demotion'],
  );
  const audits = await db.select().from(auditLog).where(eq(auditLog.action, 'translation.auto_approve_demoted'));
  assert.deepEqual(audits.map(({ entityType, entityId, performedBy, details }) => ({ entityType, entityId, performedBy, details })), [{
    entityType: 'translations', entityId: ids.below, performedBy: 'owner',
    details: {
      version: old.version + 1, previousStatus: 'approved', newStatus: 'needs_review',
      score: 96, minScore: 97, backup: path.basename(backup),
    },
  }]);
  assert.equal(now.audit, before.audit + 1);
  assert.deepEqual((await recordQueuedJobs()).map((job) => job.data), [{ translationId: ids.below, action: 'remove' }]);

  const second = await run(...argv);
  assert.equal(second.code, 0, second.stderr);
  assert.deepEqual(second.output?.selectedIds, []);
  assert.deepEqual(await protectedTables(), now);
});

test('--apply leaves a row alone that gets a new score between the read and the write', async () => {
  const id = await seedAutoApproved(96);
  const argv = ['--min-score', '97', '--apply', '--actor', 'owner', '--backup', writeBackup('Sims4Hub_Race_2026-12-31_v1.dump')];
  let child: ReturnType<typeof run> | undefined;
  // The open transaction holds the row lock: the script reads the old score, then waits at its UPDATE.
  await db.transaction(async (tx) => {
    await tx.update(translations).set({ evaluationReason: 'Scored again.', updatedAt: new Date() }).where(eq(translations.id, id));
    child = run(...argv);
    await waitForBlockedUpdate();
  });
  const { code, stderr, output } = await child!;
  assert.equal(code, 0, stderr);
  assert.deepEqual(output?.result, { demoted: [], changedMeanwhile: [id], removalRetried: [], semanticRemovalFailed: [] });
  const [row] = await db.select().from(translations).where(eq(translations.id, id));
  assert.deepEqual([row.status, row.version], ['approved', 2]);
});

test('--apply stops when Redis goes away, reports what it did, and the next run queues the missed removal', async () => {
  const id = await seedAutoApproved(96);
  await db.insert(semanticTranslationMemory).values({
    translationId: id, instanceId: '0x1', englishText: 'Good morning', vietnameseText: 'Chào buổi sáng', embeddingModel: 'test', sourceHash: 'test',
  });
  for (const queue of allQueues()) await queue.obliterate({ force: true });
  const argv = ['--min-score', '97', '--apply', '--actor', 'owner', '--backup', writeBackup('Sims4Hub_Redis_2026-12-31_v1.dump')];

  // Redis through a proxy that the test can cut.
  const redis = new URL(process.env.REDIS_URL!);
  const sockets = new Set<Socket>();
  const proxy = createServer((client) => {
    const upstream = connect(Number(redis.port), redis.hostname);
    for (const socket of [client, upstream]) sockets.add(socket.on('error', () => {}));
    client.pipe(upstream).pipe(client);
  });
  await new Promise<void>((resolve) => { proxy.listen(0, '127.0.0.1', resolve); });
  const proxied = new URL(redis);
  proxied.hostname = '127.0.0.1';
  proxied.port = String((proxy.address() as AddressInfo).port);
  const cut = () => {
    proxy.close();
    for (const socket of sockets) socket.destroy();
  };

  let child: ReturnType<typeof run> | undefined;
  try {
    await db.transaction(async (tx) => {
      await tx.select().from(translations).where(eq(translations.id, id)).for('update');
      child = runWithRedis(proxied.href, ...argv);
      await waitForBlockedUpdate();
      cut();
    });
  } finally {
    cut();
  }
  const lost = await child!;
  assert.equal(lost.code, 1, lost.stderr);
  assert.ok(/Redis did not answer/.test(lost.stderr), lost.stderr);
  const partial = { demoted: [id], changedMeanwhile: [], removalRetried: [], semanticRemovalFailed: [id] };
  assert.deepEqual(lost.output?.result, partial);
  assert.deepEqual(readReport(lost.output).result, partial);
  assert.deepEqual(await recordQueuedJobs(), []);

  // The proxy is gone: the ping fails before the first write.
  const before = await protectedTables();
  const down = await runWithRedis(proxied.href, ...argv);
  assert.equal(down.code, 1, down.stderr);
  assert.ok(/Redis did not answer/.test(down.stderr), down.stderr);
  assert.deepEqual(await protectedTables(), before);

  const retried = await run(...argv);
  assert.equal(retried.code, 0, retried.stderr);
  assert.deepEqual(retried.output?.result, { demoted: [], changedMeanwhile: [], removalRetried: [id], semanticRemovalFailed: [] });
  assert.deepEqual((await recordQueuedJobs()).map((job) => job.data), [{ translationId: id, action: 'remove' }]);
});

test('--apply refuses to start without an actor and a verified dump of the last hour, and a run needs --min-score', async () => {
  await seedAutoApproved(96);
  const before = await protectedTables();
  const good = writeBackup('Sims4Hub_Good_2026-12-31_v1.dump');
  const noChecksum = path.join(DIR, 'Sims4Hub_NoChecksum_2026-12-31_v1.dump');
  writeFileSync(noChecksum, 'dump');
  const apply = ['--min-score', '97', '--apply', '--actor', 'owner'];
  const refused: Array<[string[], RegExp]> = [
    [[], /--min-score <n> is required/],
    [['--min-score', '0'], /--min-score <n> is required/],
    [apply, /--apply needs --actor <name> and --backup/],
    [['--min-score', '97', '--apply', '--backup', good], /--apply needs --actor <name> and --backup/],
    [[...apply, '--dry-run', '--backup', good], /not both/],
    [[...apply, '--backup', writeBackup('Sims4Hub_Old_2026-12-31_v1.dump', { ageMinutes: 61 })], /older than one hour/],
    [[...apply, '--backup', writeBackup('Sims4Hub_Broken_2026-12-31_v1.dump', { sha256: '0'.repeat(64) })], /does not match its \.sha256/],
    [[...apply, '--backup', writeBackup('manual.dump')], /not a dump name/],
    [[...apply, '--backup', noChecksum], /ENOENT.*\.sha256/],
  ];
  for (const [argv, message] of refused) {
    const { code, stderr, output } = await run(...argv);
    assert.equal(code, 1, `${argv.join(' ')}: ${stderr}`);
    assert.ok(message.test(stderr), `${message}: ${stderr}`);
    assert.equal(output, null);
  }
  assert.deepEqual(await protectedTables(), before);
});
