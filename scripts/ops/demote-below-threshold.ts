// Moves rows that the AI auto-approved back to `needs_review` when their stored score is below `--min-score`, for use
// after the owner raises AUTO_APPROVE_MIN_SCORE_PERCENT. A dry run (the default) reads in a read-only transaction and
// writes a report; `--apply` needs a fresh dump of scripts/ops/backup-db.ps1. It never changes a text, never promotes
// a row and never touches a row that a person approved or edited.
import '../../lib/env-loader-config';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { and, eq, ne, sql } from 'drizzle-orm';
import { db } from '../../db';
import { auditLog, semanticTranslationMemory, translations, translationVersions } from '../../db/schema';
import { isNotScored, normalizeCandidateScores, scorePercent } from '../../domain/approval-policy/ops-guards';
import { printDbTarget } from '../../lib/env-loader';
import { parseFlags, readValue } from './_lib/cli';
import { REPORT_DIR, timestampSlug, writeReportFile } from './_lib/reports';

const BACKUP_NAME = /^Sims4Hub_[A-Za-z0-9-]+_\d{4}-\d\d-\d\d_v\d+\.dump$/;
const BACKUP_MAX_AGE_MS = 60 * 60 * 1000;
const REDIS_TIMEOUT_MS = 10_000;

type SelectedRow = { id: number; version: number; updatedAt: string; score: number };
type ApplyResult = Record<'demoted' | 'changedMeanwhile' | 'removalRetried' | 'semanticRemovalFailed', number[]>;

/**
 * One read over every translation, so the buckets add up to the table. A row is a strict auto-approval only when
 * `finalizeWorkspaceOptionEvaluations` says so: a queued approve-best run stamps its version row and its
 * `suggestion_approved` audit row with 'system' too, and only `approvalMode` in the finalize audit row differs. That row
 * carries the time just before the approval. A row without that proof, or with an approve-best run in the same minute,
 * counts as `excluded_not_strict`.
 */
const CLASSIFY = sql`
  with latest as (
    select distinct on (translation_id) translation_id, version, vietnamese_text, edited_by, edit_source
    from translation_versions
    order by translation_id, version desc
  ), approval as (
    select details->>'translationId' as translation_id, details->>'version' as version,
           max(id) as audit_id, max(created_at) as approved_at
    from audit_log
    where action = 'translation.suggestion_approved' and performed_by = 'system'
    group by 1, 2
  ), person as (
    select coalesce(details->>'translationId', case when entity_type = 'translations' then entity_id::text end) as translation_id,
           max(id) as audit_id
    from audit_log
    where performed_by <> 'system'
    group by 1
  ), finalized as (
    select entity_id, created_at, coalesce(details->>'approvalMode', '') as mode
    from audit_log
    where action = 'translation.option_evaluation_finalized' and entity_type = 'translations' and performed_by = 'system'
      and details->>'autoApprove' = 'true'
  ), classified as (
    select t.id, t.version, t.updated_at, t.vietnamese_text, t.candidate_scores,
      case
        when t.status <> 'approved' then 'excluded_status'
        when a.audit_id is null or p.audit_id > a.audit_id then 'excluded_person'
        when (
          select bool_and(f.mode = 'strict_auto') from finalized f
          where f.entity_id = t.id and f.created_at between a.approved_at - interval '1 minute' and a.approved_at
        ) then 'strict'
        else 'excluded_not_strict'
      end as bucket
    from translations t
    left join latest v on v.translation_id = t.id and v.version = t.version and v.vietnamese_text = t.vietnamese_text
      and v.edit_source = 'approve_suggestion' and v.edited_by = 'system'
    left join approval a on a.translation_id = v.translation_id::text and a.version = v.version::text
    left join person p on p.translation_id = t.id::text
  )
  select id, version, updated_at::text as updated_at, bucket,
    case when bucket = 'strict' and jsonb_typeof(candidate_scores) = 'array' then (
      select jsonb_agg(entry) from jsonb_array_elements(candidate_scores) entry
      where btrim(entry->>'text') = btrim(vietnamese_text)
    ) end as scores
  from classified
  order by id`;

async function classifyRows(minScore: number) {
  const rows = await db.transaction(
    (tx) => tx.execute<{ id: number; version: number; updated_at: string; bucket: string; scores: unknown }>(CLASSIFY),
    { accessMode: 'read only' },
  );
  const counts = { selected: 0, at_or_above: 0, no_score: 0, excluded_person: 0, excluded_not_strict: 0, excluded_status: 0 };
  const selected: SelectedRow[] = [];
  for (const row of rows) {
    if (row.bucket !== 'strict') {
      counts[row.bucket as keyof typeof counts] += 1;
      continue;
    }
    const scores = normalizeCandidateScores(row.scores)
      .filter((score) => !isNotScored(score))
      .map(scorePercent)
      .filter((score) => score !== null);
    // Two options can hold the same text: the row stays as long as one of them reaches the threshold.
    const score = scores.length > 0 ? Math.max(...scores) : null;
    if (score === null) counts.no_score += 1;
    else if (score >= minScore) counts.at_or_above += 1;
    else {
      counts.selected += 1;
      selected.push({ id: row.id, version: row.version, updatedAt: row.updated_at, score });
    }
  }
  return { counts, selected };
}

/** Returns the dump's file name, or throws when it is not a verified dump of backup-db.ps1 from the last hour. */
async function checkBackup(file: string): Promise<string> {
  const name = path.basename(file);
  if (!BACKUP_NAME.test(name)) throw new Error(`--backup ${name}: not a dump name of scripts/ops/backup-db.ps1.`);
  const ageMs = Date.now() - (await stat(file)).mtimeMs;
  if (ageMs >= BACKUP_MAX_AGE_MS) throw new Error(`--backup ${name}: older than one hour; make a new dump.`);
  const recorded = (await readFile(`${file}.sha256`, 'utf8')).trim().split(/\s+/)[0].toLowerCase();
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  if (hash.digest('hex') !== recorded) throw new Error(`--backup ${name}: the file does not match its .sha256.`);
  return name;
}

/** One transaction per row. False: the row changed after it was read, and it is left alone. */
async function demoteAutoApprovedRow(row: SelectedRow, actor: string, minScore: number, backup: string): Promise<boolean> {
  return await db.transaction(async (tx) => {
    const now = new Date();
    const version = row.version + 1;
    const [updated] = await tx
      .update(translations)
      .set({ status: 'needs_review', version, lastEditedBy: actor, lastEditedAt: now, updatedAt: now })
      // A new score changes `updated_at` but not the version.
      .where(and(
        eq(translations.id, row.id),
        eq(translations.status, 'approved'),
        eq(translations.version, row.version),
        sql`${translations.updatedAt} = ${row.updatedAt}::timestamptz`,
      ))
      .returning({ vietnameseText: translations.vietnameseText });
    if (!updated) return false;

    await tx.insert(translationVersions).values({
      translationId: row.id,
      version,
      vietnameseText: updated.vietnameseText ?? '',
      editedBy: actor,
      editSource: 'auto_approve_demotion',
      createdAt: now,
    });
    await tx.insert(auditLog).values({
      action: 'translation.auto_approve_demoted',
      entityType: 'translations',
      entityId: row.id,
      details: { version, previousStatus: 'approved', newStatus: 'needs_review', score: row.score, minScore, backup },
      performedBy: actor,
      createdAt: now,
    });
    return true;
  });
}

/** The shared Redis connection retries without end, so a command on a dead server never settles by itself. */
async function answerFromRedis<T>(command: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Redis did not answer within 10 seconds; the run stopped.')), REDIS_TIMEOUT_MS);
  });
  try {
    return await Promise.race([command, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Rows of an earlier apply that still have a semantic memory entry: their removal was never queued or never ran. */
async function demotedRowsStillInMemory(): Promise<number[]> {
  const rows = await db
    .selectDistinct({ id: translations.id })
    .from(translations)
    .innerJoin(semanticTranslationMemory, eq(semanticTranslationMemory.translationId, translations.id))
    .innerJoin(auditLog, and(
      eq(auditLog.entityType, 'translations'),
      eq(auditLog.entityId, translations.id),
      eq(auditLog.action, 'translation.auto_approve_demoted'),
    ))
    .where(ne(translations.status, 'approved'));
  return rows.map((row) => row.id);
}

/** Fills `result` as it goes, so the report is right even when a row throws. */
async function applyDemotion(selected: SelectedRow[], actor: string, minScore: number, backup: string, result: ApplyResult) {
  // Loaded here only, so a dry run never opens Redis. The ping comes before the first write.
  const [{ scheduleSemanticRemoval }, { getRedisConnection }] = await Promise.all([
    import('../../services/semantic-memory.service'),
    import('../../lib/queue'),
  ]);
  const removeFromMemory = async (id: number) => {
    // Listed as failed until Redis takes the job, because a timeout throws.
    result.semanticRemovalFailed.push(id);
    if ((await answerFromRedis(scheduleSemanticRemoval(id))).queued) result.semanticRemovalFailed.pop();
  };
  try {
    await answerFromRedis(getRedisConnection().ping());
    for (const id of await demotedRowsStillInMemory()) {
      await removeFromMemory(id);
      result.removalRetried.push(id);
    }
    for (const row of selected) {
      if (!(await demoteAutoApprovedRow(row, actor, minScore, backup))) {
        result.changedMeanwhile.push(row.id);
        continue;
      }
      result.demoted.push(row.id);
      await removeFromMemory(row.id);
    }
  } finally {
    // Not quit() or queue.close(): both wait for a server that may be gone, and every job above is already answered.
    getRedisConnection().disconnect();
  }
}

async function main() {
  const flags = parseFlags(process.argv.slice(2), ['--min-score', '--backup', '--actor'], ['--dry-run', '--apply']);
  const minScore = Number(readValue(flags, '--min-score') ?? Number.NaN);
  if (!Number.isInteger(minScore) || minScore < 1 || minScore > 100) {
    throw new Error('--min-score <n> is required: a whole number from 1 to 100, the new threshold.');
  }
  const apply = flags.has('--apply');
  if (apply && flags.has('--dry-run')) throw new Error('Use --dry-run or --apply, not both.');
  const actor = readValue(flags, '--actor');
  const backupPath = readValue(flags, '--backup');
  if (apply && (!actor || !backupPath)) {
    throw new Error('--apply needs --actor <name> and --backup <dump of scripts/ops/backup-db.ps1, less than one hour old>.');
  }
  const backup = apply && backupPath ? await checkBackup(backupPath) : null;

  printDbTarget();
  try {
    const { counts, selected } = await classifyRows(minScore);
    const reportPath = path.join(REPORT_DIR, `demote-below-threshold-${timestampSlug()}.json`);
    const report = { mode: apply ? 'apply' : 'dry-run', minScore, actor, backup, counts, selected };
    // Written before the first change, so the list of rows exists even when an apply stops halfway.
    await writeReportFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
    const result: ApplyResult | null = apply ? { demoted: [], changedMeanwhile: [], removalRetried: [], semanticRemovalFailed: [] } : null;
    try {
      if (result && actor && backup) await applyDemotion(selected, actor, minScore, backup, result);
    } finally {
      console.log(JSON.stringify({ mode: report.mode, minScore, counts, selectedIds: selected.map((row) => row.id), result, reportPath }));
      if (result) await writeReportFile(reportPath, `${JSON.stringify({ ...report, result }, null, 2)}\n`);
    }
    if (result && result.semanticRemovalFailed.length > 0) process.exitCode = 1;
  } finally {
    await db.$client.end();
  }
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
