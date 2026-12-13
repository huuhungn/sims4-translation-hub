import { createHash } from 'node:crypto';
import type { JobType } from 'bullmq';
import { and, asc, count, desc, eq, gt, ilike, inArray, isNotNull, isNull, or, sql, type SQL } from 'drizzle-orm';
import { db } from '@/db';
import {
  dictionaryReferenceEmbeddings,
  dictionaryReferenceIndexFailures,
  dictionaryReferenceIndexRuns,
  lot51StringSources,
} from '@/db/schema';
import { AppError, DatabaseError } from '@/lib/errors';
import { env } from '@/lib/env';
import {
  EMBEDDING_VECTOR_ANN_DIMENSIONS,
  EMBEDDING_VECTOR_ANN_SQL_TYPE,
  EMBEDDING_VECTOR_DIMENSIONS,
  EMBEDDING_VECTOR_SQL_TYPE,
} from '@/lib/embedding-config';
import {
  DICTIONARY_REFERENCE_INDEX_QUEUE_NAME,
  getDictionaryReferenceIndexQueue,
  getDictionaryReferenceReindexRunCancellationJobId,
  getDictionaryReferenceReindexRunId,
  type DictionaryReferenceIndexJobData,
} from '@/lib/queue';
import { isRelevantVectorDistance } from '@/lib/vector-thresholds';
import { getPackDisplayName } from '@/lib/sims-reference';
import {
  clearJobCancellation,
  getJobCancellationRequest,
  isJobCancellationError,
  requestJobCancellation,
} from '@/lib/job-cancellation';
import { embedTextWithOllama } from './context.service';
import { verifyModelExists } from './ollama.service';

export interface DictionaryReferenceMatch {
  sourceId: string;
  instanceId: string;
  instanceIdShort: string;
  pack: string;
  locale: string;
  text: string;
  distance: number | null;
  matchType: 'exact_instance' | 'vector' | 'lexical';
}

export const DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION = 'dictionary-embedding-text-hygiene-v8-qwen3-4096';

export interface DictionaryEmbeddingInput {
  rawText: string;
  rawTextHash: string;
  embeddingInputVersion: string;
  embeddingText: string;
  embeddingTextHash: string;
  sanitizedText: string;
  warnings: string[];
  lowInformation: boolean;
  reason: string | null;
}

export interface DictionaryReferenceReindexBatchResult {
  fetched: number;
  indexed: number;
  skipped: number;
  removed: number;
  failed: number;
  failures: Array<{
    sourceId: string;
    message: string;
  }>;
  nextCursor: string | null;
  done: boolean;
  stoppedEarly?: boolean;
  stoppedReason?: string;
}

export type DictionaryReferenceIndexRunStatus =
  | 'queued'
  | 'running'
  | 'stopping'
  | 'completed'
  | 'paused'
  | 'failed'
  | 'stopped';

export interface DictionaryReferenceIndexRunSummary {
  runId: string;
  status: DictionaryReferenceIndexRunStatus;
  mode: string;
  localeScope: string;
  packScope: string | null;
  cursor: string | null;
  currentSourceId: string | null;
  batchSize: number;
  totalSources: number;
  fetched: number;
  processed: number;
  indexed: number;
  skipped: number;
  removed: number;
  failed: number;
  progressPercent: number;
  lastError: string | null;
  stoppedReason: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DictionaryReferenceIndexFailureSummary {
  totalFailures: number;
  retryableFailures: number;
  quarantinedFailures: number;
  recentFailures: Array<{
    sourceId: string;
    runId: string;
    locale: string;
    pack: string;
    errorCode: string;
    errorMessage: string;
    retryable: boolean;
    attempts: number;
    lastSeenAt: string;
    sourceTextPreview: string | null;
    embeddingTextPreview: string | null;
    embeddingInputVersion: string | null;
    sanitizerWarnings: string[];
  }>;
  byErrorCode: Array<{
    errorCode: string;
    count: number;
  }>;
}

export interface DictionaryReferenceVersionBreakdown {
  key: string;
  embeddingRows: number;
  indexedSources: number;
  isCurrent: boolean;
}

export interface DictionaryReferenceSanitizerSummary {
  currentVersion: string;
  currentIndexedSources: number;
  currentEmbeddingRows: number;
  staleSources: number;
  staleEmbeddingRows: number;
  legacyEmbeddingRows: number;
  currentCoveragePercent: number;
}

export interface DictionaryReferenceEffectiveProgress {
  totalIndexableSources: number;
  indexedSources: number;
  quarantinedSources: number;
  retryableFailureSources: number;
  lowInformationSources: number;
  skippedRunSources: number;
  removedRunSources: number;
  failedRunSources: number;
  processedEffective: number;
  pendingSources: number;
  coveragePercent: number;
  effectiveProcessedPercent: number;
}

export interface DictionaryReferenceMissingDiagnostics {
  missingSources: number;
  rawMissingSources: number;
  pendingIndexableSources: number;
  effectivePendingSources: number;
  hasActionableMissingSources: boolean;
  lowInformationSources: number;
  quarantinedSources: number;
  retryableFailureSources: number;
  staleVersionSources: number;
  skippedRunSources: number;
  queuedOrRunning: boolean;
  queueHasActiveWork: boolean;
  staleQueuedRunRecord: boolean;
  currentRunStatus: DictionaryReferenceIndexRunSummary['status'] | null;
  currentRunId: string | null;
  samples: DictionaryReferenceMissingDiagnosticsSamples;
}

export interface DictionaryReferenceMissingDiagnosticsSample {
  sourceId: string;
  instanceId: string;
  instanceIdShort: string;
  pack: string;
  locale: string;
  sourceTextPreview: string;
  reason: string;
  errorCode?: string | null;
  retryable?: boolean | null;
  runId?: string | null;
  embeddingInputVersion?: string | null;
}

export interface DictionaryReferenceMissingDiagnosticsSamples {
  pendingIndexable: DictionaryReferenceMissingDiagnosticsSample[];
  retryableFailures: DictionaryReferenceMissingDiagnosticsSample[];
  quarantinedFailures: DictionaryReferenceMissingDiagnosticsSample[];
  staleVersion: DictionaryReferenceMissingDiagnosticsSample[];
  lowInformationSkipped: DictionaryReferenceMissingDiagnosticsSample[];
}

export interface DictionaryReferenceIndexOperationalStatus {
  latestRun: DictionaryReferenceIndexRunSummary | null;
  currentRun: DictionaryReferenceIndexRunSummary | null;
  resumableRun: DictionaryReferenceIndexRunSummary | null;
  recentRuns: DictionaryReferenceIndexRunSummary[];
  failureSummary: DictionaryReferenceIndexFailureSummary;
  effectiveProgress: DictionaryReferenceEffectiveProgress;
  resetAvailability: DictionaryReferenceResetAvailability;
}

export interface DictionaryReferenceReindexProgress {
  stage: 'running';
  cursor: string | null;
  currentSourceId: string | null;
  fetched: number;
  processed: number;
  indexed: number;
  skipped: number;
  removed: number;
  failed: number;
  limit: number;
}

export interface DictionaryReferenceIndexStatus {
  totalDictionaryRows: number;
  dictionaryRows: number;
  embeddingRows: number;
  indexedSources: number;
  missingSources: number;
  coveragePercent: number;
  embeddingModel: string;
  vectorLocales: string[];
  isAllLocaleVectorIndex: boolean;
  isVectorReady: boolean;
  byLocale: DictionaryReferenceCoverageBreakdown[];
  byPack: DictionaryReferenceCoverageBreakdown[];
  embeddingInputVersion: string;
  currentIndexedSources: number;
  staleSources: number;
  byVersion: DictionaryReferenceVersionBreakdown[];
  sanitizerSummary: DictionaryReferenceSanitizerSummary;
}

export function buildDictionaryReferenceMissingDiagnostics(input: {
  status: DictionaryReferenceIndexStatus;
  operationalStatus: DictionaryReferenceIndexOperationalStatus;
  queueHasActiveWork?: boolean;
}): DictionaryReferenceMissingDiagnostics {
  const progress = input.operationalStatus.effectiveProgress;
  const currentRun = input.operationalStatus.currentRun;
  const currentRunLooksQueued = Boolean(currentRun && ['queued', 'running', 'stopping'].includes(currentRun.status));
  const queueHasActiveWork = input.queueHasActiveWork ?? currentRunLooksQueued;
  const rawMissingSources = input.status.missingSources;
  const effectivePendingSources = progress.pendingSources;

  return {
    missingSources: rawMissingSources,
    rawMissingSources,
    pendingIndexableSources: effectivePendingSources,
    effectivePendingSources,
    hasActionableMissingSources: effectivePendingSources > 0,
    lowInformationSources: progress.lowInformationSources,
    quarantinedSources: progress.quarantinedSources,
    retryableFailureSources: progress.retryableFailureSources,
    staleVersionSources: input.status.staleSources,
    skippedRunSources: progress.skippedRunSources,
    queuedOrRunning: currentRunLooksQueued && queueHasActiveWork,
    queueHasActiveWork,
    staleQueuedRunRecord: currentRunLooksQueued && !queueHasActiveWork,
    currentRunStatus: currentRun?.status ?? null,
    currentRunId: currentRun?.runId ?? null,
    samples: {
      pendingIndexable: [],
      retryableFailures: [],
      quarantinedFailures: [],
      staleVersion: [],
      lowInformationSkipped: [],
    },
  };
}

export async function getDictionaryReferenceMissingDiagnosticsSamples(
  limit = 5
): Promise<DictionaryReferenceMissingDiagnosticsSamples> {
  const sampleLimit = Math.max(1, Math.min(20, limit));
  const vectorLocaleConfig = getDictionaryReferenceVectorLocaleConfig();
  const dictionaryLocaleFilter = vectorLocaleConfig.isAllLocaleVectorIndex
    ? undefined
    : inArray(lot51StringSources.lang, vectorLocaleConfig.locales);
  const failureLocaleFilter = vectorLocaleConfig.isAllLocaleVectorIndex
    ? undefined
    : inArray(dictionaryReferenceIndexFailures.locale, vectorLocaleConfig.locales);

  const compactSourcePreview = (value: string | null | undefined) => (value ?? '').slice(0, 180);
  const compactSourceRow = (row: {
    sourceId: string;
    instanceId: string;
    instanceIdShort: string;
    pack: string;
    locale: string;
    sourceTextPreview: string | null;
    reason: string;
    errorCode?: string | null;
    retryable?: boolean | null;
    runId?: string | null;
    embeddingInputVersion?: string | null;
  }): DictionaryReferenceMissingDiagnosticsSample => ({
    sourceId: row.sourceId,
    instanceId: row.instanceId,
    instanceIdShort: row.instanceIdShort,
    pack: row.pack,
    locale: row.locale,
    sourceTextPreview: compactSourcePreview(row.sourceTextPreview),
    reason: row.reason,
    errorCode: row.errorCode ?? null,
    retryable: row.retryable ?? null,
    runId: row.runId ?? null,
    embeddingInputVersion: row.embeddingInputVersion ?? null,
  });

  const [pendingRows, retryableRows, quarantinedRows, staleRows, lowInformationRows] = await Promise.all([
    db
      .select({
        sourceId: sql<string>`${lot51StringSources.id}::text`,
        instanceId: lot51StringSources.instanceId,
        instanceIdShort: lot51StringSources.instanceIdShort,
        pack: lot51StringSources.pack,
        locale: lot51StringSources.lang,
        sourceTextPreview: lot51StringSources.value,
        reason: sql<string>`'Missing current vector embedding'`,
      })
      .from(lot51StringSources)
      .where(
        and(
          dictionaryLocaleFilter,
          sql`not exists (
            select 1
            from ${dictionaryReferenceEmbeddings}
            where ${dictionaryReferenceEmbeddings.sourceId} = ${lot51StringSources.id}
              and ${dictionaryReferenceEmbeddings.embeddingModel} = ${env.OLLAMA_EMBED_MODEL}
              and coalesce(${dictionaryReferenceEmbeddings.embeddingInputVersion}, '') = ${DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION}
          )`
        )
      )
      .orderBy(asc(lot51StringSources.pack), asc(lot51StringSources.lang), asc(lot51StringSources.instanceId))
      .limit(sampleLimit),
    db
      .select({
        sourceId: sql<string>`${dictionaryReferenceIndexFailures.sourceId}::text`,
        instanceId: dictionaryReferenceIndexFailures.instanceId,
        instanceIdShort: dictionaryReferenceIndexFailures.instanceIdShort,
        pack: dictionaryReferenceIndexFailures.pack,
        locale: dictionaryReferenceIndexFailures.locale,
        sourceTextPreview: dictionaryReferenceIndexFailures.sourceTextPreview,
        reason: sql<string>`'Retryable embedding failure'`,
        errorCode: dictionaryReferenceIndexFailures.errorCode,
        retryable: dictionaryReferenceIndexFailures.retryable,
        runId: dictionaryReferenceIndexFailures.runId,
        embeddingInputVersion: dictionaryReferenceIndexFailures.embeddingInputVersion,
      })
      .from(dictionaryReferenceIndexFailures)
      .where(
        and(
          eq(dictionaryReferenceIndexFailures.embeddingModel, env.OLLAMA_EMBED_MODEL),
          eq(dictionaryReferenceIndexFailures.retryable, true),
          failureLocaleFilter
        )
      )
      .orderBy(desc(dictionaryReferenceIndexFailures.lastSeenAt))
      .limit(sampleLimit),
    db
      .select({
        sourceId: sql<string>`${dictionaryReferenceIndexFailures.sourceId}::text`,
        instanceId: dictionaryReferenceIndexFailures.instanceId,
        instanceIdShort: dictionaryReferenceIndexFailures.instanceIdShort,
        pack: dictionaryReferenceIndexFailures.pack,
        locale: dictionaryReferenceIndexFailures.locale,
        sourceTextPreview: dictionaryReferenceIndexFailures.sourceTextPreview,
        reason: sql<string>`'Quarantined non-retryable embedding failure'`,
        errorCode: dictionaryReferenceIndexFailures.errorCode,
        retryable: dictionaryReferenceIndexFailures.retryable,
        runId: dictionaryReferenceIndexFailures.runId,
        embeddingInputVersion: dictionaryReferenceIndexFailures.embeddingInputVersion,
      })
      .from(dictionaryReferenceIndexFailures)
      .where(
        and(
          eq(dictionaryReferenceIndexFailures.embeddingModel, env.OLLAMA_EMBED_MODEL),
          eq(dictionaryReferenceIndexFailures.retryable, false),
          sql`${dictionaryReferenceIndexFailures.errorCode} <> 'skipped_low_information'`,
          failureLocaleFilter
        )
      )
      .orderBy(desc(dictionaryReferenceIndexFailures.lastSeenAt))
      .limit(sampleLimit),
    db
      .select({
        sourceId: sql<string>`${lot51StringSources.id}::text`,
        instanceId: lot51StringSources.instanceId,
        instanceIdShort: lot51StringSources.instanceIdShort,
        pack: lot51StringSources.pack,
        locale: lot51StringSources.lang,
        sourceTextPreview: lot51StringSources.value,
        reason: sql<string>`'Embedding input version is stale'`,
        embeddingInputVersion: dictionaryReferenceEmbeddings.embeddingInputVersion,
      })
      .from(dictionaryReferenceEmbeddings)
      .innerJoin(lot51StringSources, eq(lot51StringSources.id, dictionaryReferenceEmbeddings.sourceId))
      .where(
        and(
          eq(dictionaryReferenceEmbeddings.embeddingModel, env.OLLAMA_EMBED_MODEL),
          dictionaryLocaleFilter,
          sql`coalesce(${dictionaryReferenceEmbeddings.embeddingInputVersion}, '') <> ${DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION}`
        )
      )
      .orderBy(asc(lot51StringSources.pack), asc(lot51StringSources.lang), asc(lot51StringSources.instanceId))
      .limit(sampleLimit),
    db
      .select({
        sourceId: sql<string>`${dictionaryReferenceIndexFailures.sourceId}::text`,
        instanceId: dictionaryReferenceIndexFailures.instanceId,
        instanceIdShort: dictionaryReferenceIndexFailures.instanceIdShort,
        pack: dictionaryReferenceIndexFailures.pack,
        locale: dictionaryReferenceIndexFailures.locale,
        sourceTextPreview: dictionaryReferenceIndexFailures.sourceTextPreview,
        reason: sql<string>`'Low-information row intentionally skipped'`,
        errorCode: dictionaryReferenceIndexFailures.errorCode,
        retryable: dictionaryReferenceIndexFailures.retryable,
        runId: dictionaryReferenceIndexFailures.runId,
        embeddingInputVersion: dictionaryReferenceIndexFailures.embeddingInputVersion,
      })
      .from(dictionaryReferenceIndexFailures)
      .where(
        and(
          eq(dictionaryReferenceIndexFailures.embeddingModel, env.OLLAMA_EMBED_MODEL),
          eq(dictionaryReferenceIndexFailures.errorCode, 'skipped_low_information'),
          failureLocaleFilter
        )
      )
      .orderBy(desc(dictionaryReferenceIndexFailures.lastSeenAt))
      .limit(sampleLimit),
  ]);

  return {
    pendingIndexable: pendingRows.map(compactSourceRow),
    retryableFailures: retryableRows.map(compactSourceRow),
    quarantinedFailures: quarantinedRows.map(compactSourceRow),
    staleVersion: staleRows.map(compactSourceRow),
    lowInformationSkipped: lowInformationRows.map(compactSourceRow),
  };
}

export interface DictionaryReferenceIndexFailureFilter {
  sourceIds?: string[];
  runId?: string;
  locale?: string;
  pack?: string;
  errorCode?: string;
  retryable?: boolean;
  limit?: number;
}

export interface DictionaryReferenceIndexFailureListItem {
  id: number;
  sourceId: string;
  runId: string;
  sourceHash: string;
  instanceId: string;
  instanceIdShort: string;
  locale: string;
  pack: string;
  embeddingModel: string;
  errorCode: string;
  errorMessage: string;
  retryable: boolean;
  attempts: number;
  firstSeenAt: string;
  lastSeenAt: string;
  sourceText: string | null;
  sanitizedPreview: string | null;
  sourceTextPreview: string | null;
  embeddingTextPreview: string | null;
  embeddingInputVersion: string | null;
  sanitizerWarnings: string[];
  embeddingInputPreview: {
    full: string;
    compact: string;
    minimal: string;
    embeddingText: string;
    sanitizedText: string;
    embeddingInputVersion: string;
    warnings: string[];
    lowInformation: boolean;
    reason: string | null;
  } | null;
}

export interface DictionaryReferenceResetAvailability {
  canReset: boolean;
  blockers: string[];
  activeJobs: number;
  queuedJobs: number;
  staleActiveJobs?: number;
  stopRequestedActiveJobs?: number;
}

export interface DictionaryReferenceReindexQueueActivity {
  activeJobs: number;
  queuedJobs: number;
  blockingActiveJobs: number;
  blockingQueuedJobs: number;
  stopRequestedActiveJobs: number;
  staleStopRequestedActiveJobs: number;
}

export interface DictionaryReferenceResetResult {
  scope: DictionaryReferenceResetScope;
  embeddingsDeleted: number;
  failuresDeleted: number;
  runsDeleted: number;
  queueJobsRemoved: number;
  resetAvailability: DictionaryReferenceResetAvailability;
}

export type DictionaryReferenceResetScope = 'selected' | 'run' | 'pack' | 'locale' | 'model' | 'all';

export interface DictionaryReferenceCoverageBreakdown {
  key: string;
  dictionaryRows: number;
  embeddingRows: number;
  indexedSources: number;
  missingSources: number;
  coveragePercent: number;
}

function buildDictionaryReferenceSourceHash(input: {
  sourceHash: string;
  rawTextHash: string;
  embeddingTextHash: string;
  pack: string;
  locale: string;
  embeddingModel: string;
  embeddingInputVersion: string;
}): string {
  return createHash('sha256')
    .update(JSON.stringify(input))
    .digest('hex');
}

function hashText(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function truncatePreview(value: string, maxChars = 500): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, maxChars).replace(/\s+\S*$/, '').trim()}...`;
}

function getDictionaryEmbeddingInputPreview(row: {
  value: string;
  pack: string;
  lang: string;
}): {
  full: string;
  compact: string;
  minimal: string;
  sanitized: string;
  embeddingText: string;
  embeddingInputVersion: string;
  warnings: string[];
  lowInformation: boolean;
  reason: string | null;
} {
  const input = buildDictionaryEmbeddingInput(row);

  return {
    full: input.embeddingText,
    compact: input.embeddingText,
    minimal: input.embeddingText,
    sanitized: input.sanitizedText,
    embeddingText: input.embeddingText,
    embeddingInputVersion: input.embeddingInputVersion,
    warnings: input.warnings,
    lowInformation: input.lowInformation,
    reason: input.reason,
  };
}

function isTokenLikeBracketContent(value: string): boolean {
  const content = value.trim();
  if (!content) return true;
  if (/\s/.test(content)) return false;
  return (
    /^[A-Z0-9_.:|/\-]+$/.test(content) ||
    /^(sim|pronoun|gender|trait|buff|commodity|career|skill|object|npc|player|target)/i.test(content) ||
    /[%{}<>]/.test(content)
  );
}

export function sanitizeDictionaryTextForEmbedding(value: string): string {
  return sanitizeDictionaryTextForEmbeddingWithWarnings(value).text;
}

function sanitizeDictionaryTextForEmbeddingWithWarnings(value: string): {
  text: string;
  warnings: string[];
} {
  const warnings = new Set<string>();
  let text = value
    .normalize('NFKC')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, () => {
      warnings.add('control_chars_removed');
      return ' ';
    })
    .replace(/[\uD800-\uDFFF]/g, () => {
      warnings.add('invalid_surrogate_removed');
      return ' ';
    })
    .replace(/<\/?[A-Za-z][^<>]{0,120}>/g, () => {
      warnings.add('html_like_tags_removed');
      return ' SIM_TAG ';
    })
    .replace(/\{[^{}\r\n]{1,160}\}/g, () => {
      warnings.add('sims_placeholders_normalized');
      return ' SIM_PLACEHOLDER ';
    })
    .replace(/%%|%\w+/g, () => {
      warnings.add('percent_tokens_normalized');
      return ' SIM_TOKEN ';
    })
    .replace(/\[([^\]\r\n]{0,120})\]/g, (match, inner: string) => {
      if (isTokenLikeBracketContent(inner)) {
        warnings.add('bracket_tokens_normalized');
        return ' SIM_TOKEN ';
      }
      warnings.add('bracket_text_unwrapped');
      return ` ${inner} `;
    });

  if (/\s{2,}/.test(text)) {
    warnings.add('whitespace_collapsed_for_embedding');
  }

  text = text.replace(/\s+/g, ' ').trim();

  return {
    text,
    warnings: Array.from(warnings),
  };
}

function truncateDictionaryEmbeddingInput(value: string, maxChars = 1200): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxChars) {
    return normalized;
  }

  return normalized.slice(0, maxChars).replace(/\s+\S*$/, '').trim() || normalized.slice(0, maxChars);
}

export function buildDictionaryEmbeddingInput(row: {
  value: string;
  pack: string;
  lang: string;
}): DictionaryEmbeddingInput {
  const packLabel = row.pack && row.pack !== 'BASE_GAME' ? getPackDisplayName(row.pack) || row.pack : 'Base Game';
  const { text: sanitizedText, warnings } = sanitizeDictionaryTextForEmbeddingWithWarnings(row.value);
  const contentWords = sanitizedText
    .replace(/\bSIM_(PLACEHOLDER|TOKEN|TAG)\b/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const lowInformation =
    sanitizedText.length === 0 ||
    contentWords.length === 0 ||
    (contentWords.length === 1 && contentWords[0].length <= 1);
  const reason = lowInformation
    ? 'Dictionary source has no meaningful lexical content after Sims token/tag cleanup.'
    : null;
  const embeddingText = truncateDictionaryEmbeddingInput(
    `[The Sims 4 ${packLabel}] [${row.lang}] ${sanitizedText}`,
    1200
  );

  return {
    rawText: row.value,
    rawTextHash: hashText(row.value),
    embeddingInputVersion: DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION,
    embeddingText,
    embeddingTextHash: hashText(embeddingText),
    sanitizedText,
    warnings,
    lowInformation,
    reason,
  };
}

function buildDictionaryReferenceCurrentSourceHash(row: {
  sourceHash: string;
  value: string;
  pack: string;
  lang: string;
}): string {
  const embeddingInput = buildDictionaryEmbeddingInput(row);
  return buildDictionaryReferenceSourceHash({
    sourceHash: row.sourceHash,
    rawTextHash: embeddingInput.rawTextHash,
    embeddingTextHash: embeddingInput.embeddingTextHash,
    pack: row.pack,
    locale: row.lang,
    embeddingModel: env.OLLAMA_EMBED_MODEL,
    embeddingInputVersion: embeddingInput.embeddingInputVersion,
  });
}

const EMBEDDING_STOP_WORDS = new Set([
  'the',
  'and',
  'that',
  'this',
  'with',
  'from',
  'into',
  'your',
  'you',
  'for',
  'are',
  'was',
  'were',
  'will',
  'would',
  'could',
  'should',
  'have',
  'has',
  'had',
  'not',
  'but',
  'about',
  'while',
  'when',
  'where',
  'what',
  'who',
  'all',
  'one',
  'out',
  'before',
  'after',
]);

const EMBEDDING_GENERIC_MARKETING_WORDS = new Set([
  'perfect',
  'great',
  'good',
  'best',
  'beautiful',
  'wonderful',
  'lovely',
  'nice',
  'little',
  'ready',
]);

function compactDictionaryTextForEmbedding(value: string): string {
  const words = sanitizeDictionaryTextForEmbedding(value)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(/\s+/)
    .map((word) => word.trim())
    .filter(Boolean)
    .filter((word) => word.length > 2 || /^SIM_/.test(word))
    .filter((word) => !EMBEDDING_STOP_WORDS.has(word.toLowerCase()))
    .slice(0, 80);

  return words.join(' ') || 'empty dictionary reference';
}

function getDictionaryEmbeddingSentenceAnchor(value: string): string {
  const sanitized = sanitizeDictionaryTextForEmbedding(value);
  const sentences = sanitized
    .split(/(?<=[.!?])\s+/u)
    .map((sentence) => sentence.trim())
    .filter(Boolean)
    .filter((sentence) => {
      const lexicalWords = sentence
        .replace(/\bSIM_(PLACEHOLDER|TOKEN|TAG)\b/g, ' ')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .split(/\s+/)
        .filter((word) => word.length > 2);

      return lexicalWords.length >= 3;
    });
  const anchor = sentences[0] ?? sanitized;

  return truncateDictionaryEmbeddingInput(anchor, 260) || compactDictionaryTextForEmbedding(value);
}

function getDictionaryEmbeddingKeywordAnchor(value: string): string {
  const words = sanitizeDictionaryTextForEmbedding(value)
    .replace(/\bSIM_(PLACEHOLDER|TOKEN|TAG)\b/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(/\s+/)
    .map((word) => word.trim())
    .filter(Boolean)
    .filter((word) => word.length > 2)
    .filter((word) => !EMBEDDING_STOP_WORDS.has(word.toLowerCase()))
    .filter((word) => !EMBEDDING_GENERIC_MARKETING_WORDS.has(word.toLowerCase()));
  const seen = new Set<string>();
  const uniqueWords = words.filter((word) => {
    const key = word.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return uniqueWords.slice(0, 24).join(' ') || compactDictionaryTextForEmbedding(value);
}

function getDictionaryEmbeddingSemanticAnchor(value: string): string {
  const words = sanitizeDictionaryTextForEmbedding(value)
    .replace(/\bSIM_(PLACEHOLDER|TOKEN|TAG)\b/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(/\s+/)
    .map((word) => word.trim())
    .filter(Boolean)
    .filter((word) => word.length > 2)
    .filter((word) => !EMBEDDING_STOP_WORDS.has(word.toLowerCase()))
    .filter((word) => !EMBEDDING_GENERIC_MARKETING_WORDS.has(word.toLowerCase()));
  const seen = new Set<string>();
  const uniqueWords = words.filter((word) => {
    const key = word.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return uniqueWords.slice(0, 12).join(' ') || 'dictionary reference text';
}

function preserveRawDictionaryTextForEmbedding(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

type DictionaryReferenceIndexCancellationOptions = {
  signal?: AbortSignal;
  timeoutMs?: number;
  assertNotCancelled?: () => Promise<void>;
  runId?: string;
};

type DictionaryReferenceEmbeddingAttempt = {
  label:
    | 'full'
    | 'source_only'
    | 'raw_preserve'
    | 'sentence_anchor'
    | 'compact'
    | 'keyword_anchor'
    | 'semantic_anchor';
  text: string;
  warning: string | null;
};

type DictionaryReferenceEmbeddingResult = {
  embedding: number[];
  embeddingText: string;
  embeddingTextHash: string;
  warnings: string[];
};

async function assertDictionaryReferenceIndexNotCancelled(
  options: DictionaryReferenceIndexCancellationOptions = {}
): Promise<void> {
  if (options.signal?.aborted) {
    const reason = options.signal.reason;
    if (reason instanceof Error) throw reason;
    throw new Error('Dictionary reference indexing was aborted.');
  }

  await options.assertNotCancelled?.();
}

async function findStoredDictionaryEmbedding(text: string): Promise<number[] | null> {
  const [row] = await db
    .select({ embedding: dictionaryReferenceEmbeddings.embedding })
    .from(dictionaryReferenceEmbeddings)
    .where(
      and(
        eq(dictionaryReferenceEmbeddings.embeddingTextHash, hashText(text)),
        eq(dictionaryReferenceEmbeddings.embeddingModel, env.OLLAMA_EMBED_MODEL),
        isNotNull(dictionaryReferenceEmbeddings.embedding)
      )
    )
    .limit(1);
  return row?.embedding ?? null;
}

async function embedDictionaryReferenceText(
  input: DictionaryEmbeddingInput,
  options: DictionaryReferenceIndexCancellationOptions & {
    /** Query path only: reuse a vector already indexed for the identical text. Indexing always re-embeds. */
    reuseStoredVector?: boolean;
  } = {}
): Promise<DictionaryReferenceEmbeddingResult> {
  const attempts = buildDictionaryEmbeddingAttempts(input);
  const failedAttempts: string[] = [];
  let lastError: unknown = null;

  for (const attempt of attempts) {
    await assertDictionaryReferenceIndexNotCancelled(options);
    try {
      const embedding = await embedTextWithOllama(
        attempt.text,
        options.timeoutMs ?? env.DICTIONARY_REFERENCE_EMBED_TIMEOUT_MS,
        {
          signal: options.signal,
          storedVector: options.reuseStoredVector ? () => findStoredDictionaryEmbedding(attempt.text) : undefined,
        }
      );
      const warnings = attempt.warning ? [...input.warnings, attempt.warning] : input.warnings;
      return {
        embedding,
        embeddingText: attempt.text,
        embeddingTextHash: hashText(attempt.text),
        warnings,
      };
    } catch (error) {
      if (options.signal?.aborted || isJobCancellationError(error)) {
        throw error;
      }

      lastError = error;
      failedAttempts.push(attempt.label);
      if (!isRecoverableSourceEmbeddingError(error)) {
        throw error;
      }
    }
  }

  throw new Error(
    `Dictionary embedding failed after ${failedAttempts.join(', ')} input fallback attempts. ` +
      `Last error: ${getErrorMessage(lastError)}`
  );
}

export function buildDictionaryEmbeddingAttempts(input: DictionaryEmbeddingInput): DictionaryReferenceEmbeddingAttempt[] {
  const attempts: DictionaryReferenceEmbeddingAttempt[] = [];
  const seen = new Set<string>();
  const addAttempt = (attempt: DictionaryReferenceEmbeddingAttempt) => {
    const normalized = truncateDictionaryEmbeddingInput(attempt.text, 1200);
    if (!normalized || seen.has(normalized)) return;
    seen.add(normalized);
    attempts.push({ ...attempt, text: normalized });
  };

  addAttempt({
    label: 'full',
    text: input.embeddingText,
    warning: null,
  });
  addAttempt({
    label: 'source_only',
    text: input.sanitizedText,
    warning: 'embedding_fallback_source_only',
  });
  addAttempt({
    label: 'raw_preserve',
    text: preserveRawDictionaryTextForEmbedding(input.rawText),
    warning: 'embedding_fallback_raw_preserve',
  });
  addAttempt({
    label: 'sentence_anchor',
    text: getDictionaryEmbeddingSentenceAnchor(input.rawText),
    warning: 'embedding_fallback_sentence_anchor',
  });
  addAttempt({
    label: 'compact',
    text: compactDictionaryTextForEmbedding(input.rawText),
    warning: 'embedding_fallback_compact',
  });
  addAttempt({
    label: 'keyword_anchor',
    text: getDictionaryEmbeddingKeywordAnchor(input.rawText),
    warning: 'embedding_fallback_keyword_anchor',
  });
  addAttempt({
    label: 'semantic_anchor',
    text: getDictionaryEmbeddingSemanticAnchor(input.rawText),
    warning: 'embedding_fallback_semantic_anchor',
  });

  return attempts;
}

function normalizeLimit(value: number | undefined, fallback: number, max: number): number {
  if (!value || Number.isNaN(value) || value < 1) {
    return fallback;
  }

  return Math.min(Math.floor(value), max);
}

const CROSS_LOCALE_REFERENCE_LOCALE_PRIORITY = [
  'English',
  'French',
  'German',
  'Spanish',
  'Italian',
  'Portuguese',
  'Dutch',
  'Polish',
  'Japanese',
  'Korean',
  'Chinese',
  'Russian',
] as const;

function getCrossLocaleReferenceLocaleRank(locale: string): number {
  const normalized = locale.toLowerCase();
  const index = CROSS_LOCALE_REFERENCE_LOCALE_PRIORITY.findIndex((candidate) =>
    normalized.startsWith(candidate.toLowerCase())
  );

  return index === -1 ? CROSS_LOCALE_REFERENCE_LOCALE_PRIORITY.length : index;
}

function getDictionaryReferenceVectorLocaleConfig(): {
  locales: string[];
  isAllLocaleVectorIndex: boolean;
} {
  const rawLocales = env.DICTIONARY_REFERENCE_VECTOR_LOCALES
    .split(',')
    .map((locale) => locale.trim())
    .filter(Boolean);

  if (rawLocales.some((locale) => locale === '*' || locale.toLowerCase() === 'all')) {
    return { locales: [], isAllLocaleVectorIndex: true };
  }

  return {
    locales: rawLocales.length > 0 ? rawLocales : ['English'],
    isAllLocaleVectorIndex: false,
  };
}

export function shouldVectorIndexDictionaryReferenceLocale(locale: string): boolean {
  const config = getDictionaryReferenceVectorLocaleConfig();
  return config.isAllLocaleVectorIndex || config.locales.includes(locale);
}

function getDictionaryReferenceVectorLocaleScopeLabel(): string {
  const config = getDictionaryReferenceVectorLocaleConfig();
  return config.isAllLocaleVectorIndex ? 'all' : config.locales.join(',') || 'English';
}

function serializeRun(row: typeof dictionaryReferenceIndexRuns.$inferSelect): DictionaryReferenceIndexRunSummary {
  const totalSources = Number(row.totalSources ?? 0);
  const processed = Number(row.processed ?? 0);

  return {
    runId: row.runId,
    status: row.status as DictionaryReferenceIndexRunStatus,
    mode: row.mode,
    localeScope: row.localeScope,
    packScope: row.packScope,
    cursor: row.cursor,
    currentSourceId: row.currentSourceId,
    batchSize: Number(row.batchSize ?? 0),
    totalSources,
    fetched: Number(row.fetched ?? 0),
    processed,
    indexed: Number(row.indexed ?? 0),
    skipped: Number(row.skipped ?? 0),
    removed: Number(row.removed ?? 0),
    failed: Number(row.failed ?? 0),
    progressPercent:
      totalSources > 0 ? Math.min(100, Math.round((processed / totalSources) * 10000) / 100) : 0,
    lastError: row.lastError,
    stoppedReason: row.stoppedReason,
    startedAt: row.startedAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function classifyDictionaryReferenceIndexError(error: unknown): {
  code: string;
  retryable: boolean;
  infrastructure: boolean;
} {
  const message = getErrorMessage(error);
  if (/low-information dictionary reference|no meaningful lexical content/i.test(message)) {
    return {
      code: 'skipped_low_information',
      retryable: false,
      infrastructure: false,
    };
  }

  if (isRecoverableSourceEmbeddingError(error)) {
    return {
      code: 'embedding_non_finite',
      retryable: false,
      infrastructure: false,
    };
  }

  if (/fetch failed|ECONNREFUSED|ECONNRESET|ETIMEDOUT|AbortError|timeout|timed out|Ollama/i.test(message)) {
    return {
      code: 'embedding_provider_unavailable',
      retryable: true,
      infrastructure: true,
    };
  }

  if (/database|postgres|SQL|relation|constraint/i.test(message)) {
    return {
      code: 'database_error',
      retryable: true,
      infrastructure: true,
    };
  }

  return {
    code: 'source_index_error',
    retryable: true,
    infrastructure: false,
  };
}

function getErrorMessage(error: unknown): string {
  if (error instanceof DatabaseError && error.originalError) {
    return getErrorMessage(error.originalError);
  }

  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

function isRecoverableSourceEmbeddingError(error: unknown): boolean {
  const message = getErrorMessage(error);
  return /unsupported value:\s*NaN|non-finite value|contains NaN/i.test(message);
}

export function validateDictionaryEmbeddingVector(sourceId: string, embedding: unknown): asserts embedding is number[] {
  if (!Array.isArray(embedding)) {
    throw new Error(`Embedding for source ${sourceId} is not an array.`);
  }

  if (embedding.length !== EMBEDDING_VECTOR_DIMENSIONS) {
    throw new Error(
      `Embedding for source ${sourceId} has ${embedding.length} dimensions; expected ${EMBEDDING_VECTOR_DIMENSIONS}.`
    );
  }

  const invalidIndex = embedding.findIndex((value) => !Number.isFinite(value));
  if (invalidIndex >= 0) {
    throw new Error(`Embedding for source ${sourceId} contains a non-finite value at index ${invalidIndex}.`);
  }
}

async function queueDictionaryReferenceJob(
  action: 'sync' | 'remove' | 'reindex_all',
  input: { sourceId?: string; cursor?: string; limit?: number; runId?: string; mode?: 'new' | 'resume' | 'stale' } = {}
): Promise<unknown> {
  const queue = getDictionaryReferenceIndexQueue();
  const stablePart = input.sourceId ?? input.cursor ?? 'root';
  const jobId =
    action === 'reindex_all'
      ? `${DICTIONARY_REFERENCE_INDEX_QUEUE_NAME}-${action}-${input.runId ?? `manual-${Date.now().toString(36)}`}-${stablePart}`
      : `${DICTIONARY_REFERENCE_INDEX_QUEUE_NAME}-${action}-${stablePart}`;

  return await queue.add(
    'dictionary-reference-index',
    { action, ...input },
    {
      jobId,
    }
  );
}

async function findRunningDictionaryReferenceReindexJob(): Promise<unknown | null> {
  const queue = getDictionaryReferenceIndexQueue();

  try {
    const [jobs, currentRunIds] = await Promise.all([
      queue.getJobs(['active', 'waiting', 'delayed']),
      getCurrentDictionaryReferenceReindexRunIds(),
    ]);

    for (const job of jobs) {
      const data = job.data as Partial<DictionaryReferenceIndexJobData> | undefined;
      if (data?.action !== 'reindex_all') {
        continue;
      }

      const state = typeof job.getState === 'function' ? await job.getState() : 'unknown';
      if (await isStaleStopRequestedReindexJob(job as DictionaryReferenceQueueJobRecord, state, currentRunIds)) {
        continue;
      }

      return job;
    }

    return null;
  } catch (error) {
    console.warn('[DictionaryReference] Failed to inspect running reindex jobs before enqueue.', error);
    return null;
  }
}

function getCurrentEmbeddingVersionFilter() {
  return eq(
    dictionaryReferenceEmbeddings.embeddingInputVersion,
    DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION
  );
}

function getStaleDictionaryReferenceEmbeddingFilter() {
  return or(
    isNull(dictionaryReferenceEmbeddings.id),
    sql`coalesce(${dictionaryReferenceEmbeddings.embeddingInputVersion}, '') <> ${DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION}`
  );
}

function getActiveDictionarySourceFilter() {
  return eq(lot51StringSources.sourceLifecycle, 'active');
}

async function countIndexableDictionaryReferenceRows(mode: 'new' | 'resume' | 'stale' = 'new'): Promise<number> {
  const vectorLocaleConfig = getDictionaryReferenceVectorLocaleConfig();
  const localeFilter = vectorLocaleConfig.isAllLocaleVectorIndex
    ? undefined
    : inArray(lot51StringSources.lang, vectorLocaleConfig.locales);
  const query = db
    .select({ total: count() })
    .from(lot51StringSources);
  const [row] =
    mode === 'stale'
      ? await query
          .leftJoin(
            dictionaryReferenceEmbeddings,
            and(
              eq(dictionaryReferenceEmbeddings.sourceId, lot51StringSources.id),
              eq(dictionaryReferenceEmbeddings.embeddingModel, env.OLLAMA_EMBED_MODEL)
            )
          )
          .where(and(localeFilter, getActiveDictionarySourceFilter(), getStaleDictionaryReferenceEmbeddingFilter()))
      : await query.where(and(localeFilter, getActiveDictionarySourceFilter()));

  return Number(row?.total ?? 0);
}

async function getDictionaryReferenceIndexRunById(runId: string): Promise<DictionaryReferenceIndexRunSummary | null> {
  const [row] = await db
    .select()
    .from(dictionaryReferenceIndexRuns)
    .where(eq(dictionaryReferenceIndexRuns.runId, runId))
    .limit(1);

  return row ? serializeRun(row) : null;
}

async function findLatestResumableDictionaryReferenceIndexRun(): Promise<DictionaryReferenceIndexRunSummary | null> {
  const [row] = await db
    .select()
    .from(dictionaryReferenceIndexRuns)
    .where(inArray(dictionaryReferenceIndexRuns.status, ['paused', 'failed', 'stopped']))
    .orderBy(desc(dictionaryReferenceIndexRuns.updatedAt), desc(dictionaryReferenceIndexRuns.id))
    .limit(1);

  return row ? serializeRun(row) : null;
}

async function upsertDictionaryReferenceIndexRun(input: {
  runId: string;
  status: DictionaryReferenceIndexRunStatus;
  mode: 'new' | 'resume' | 'stale';
  cursor?: string | null;
  limit: number;
  stoppedReason?: string | null;
  lastError?: string | null;
}): Promise<DictionaryReferenceIndexRunSummary> {
  const totalSources = await countIndexableDictionaryReferenceRows(input.mode);
  const [row] = await db
    .insert(dictionaryReferenceIndexRuns)
    .values({
      runId: input.runId,
      status: input.status,
      mode: input.mode,
      localeScope: getDictionaryReferenceVectorLocaleScopeLabel(),
      cursor: input.cursor ?? null,
      batchSize: input.limit,
      totalSources,
      stoppedReason: input.stoppedReason ?? null,
      lastError: input.lastError ?? null,
      createdAt: sql`now()`,
      updatedAt: sql`now()`,
    })
    .onConflictDoUpdate({
      target: dictionaryReferenceIndexRuns.runId,
      set: {
        status: input.status,
        mode: input.mode,
        localeScope: getDictionaryReferenceVectorLocaleScopeLabel(),
        cursor: input.cursor ?? null,
        batchSize: input.limit,
        totalSources,
        stoppedReason: input.stoppedReason ?? null,
        lastError: input.lastError ?? null,
        completedAt: null,
        updatedAt: sql`now()`,
      },
    })
    .returning();

  return serializeRun(row);
}

export async function markDictionaryReferenceIndexRunRunning(input: {
  runId: string;
  cursor?: string | null;
  currentSourceId?: string | null;
  limit?: number;
}): Promise<void> {
  await db
    .update(dictionaryReferenceIndexRuns)
    .set({
      status: 'running',
      cursor: input.cursor ?? null,
      currentSourceId: input.currentSourceId ?? null,
      ...(input.limit ? { batchSize: input.limit } : {}),
      startedAt: sql`coalesce(${dictionaryReferenceIndexRuns.startedAt}, now())`,
      stoppedReason: null,
      updatedAt: sql`now()`,
    })
    .where(eq(dictionaryReferenceIndexRuns.runId, input.runId));
}

export async function updateDictionaryReferenceIndexRunProgress(input: {
  runId: string;
  cursor?: string | null;
  currentSourceId?: string | null;
}): Promise<void> {
  await db
    .update(dictionaryReferenceIndexRuns)
    .set({
      cursor: input.cursor ?? null,
      currentSourceId: input.currentSourceId ?? null,
      updatedAt: sql`now()`,
    })
    .where(eq(dictionaryReferenceIndexRuns.runId, input.runId));
}

export async function applyDictionaryReferenceIndexBatchResult(input: {
  runId: string;
  cursor?: string | null;
  result: DictionaryReferenceReindexBatchResult;
}): Promise<DictionaryReferenceIndexRunSummary | null> {
  const status: DictionaryReferenceIndexRunStatus = input.result.stoppedEarly
    ? 'paused'
    : input.result.done
      ? 'completed'
      : 'queued';
  const cursor = input.result.stoppedEarly
    ? input.cursor ?? null
    : input.result.nextCursor ?? input.cursor ?? null;
  const [row] = await db
    .update(dictionaryReferenceIndexRuns)
    .set({
      status,
      cursor,
      currentSourceId: cursor,
      fetched: sql`${dictionaryReferenceIndexRuns.fetched} + ${input.result.fetched}`,
      processed: sql`${dictionaryReferenceIndexRuns.processed} + ${input.result.indexed + input.result.skipped + input.result.removed + input.result.failed}`,
      indexed: sql`${dictionaryReferenceIndexRuns.indexed} + ${input.result.indexed}`,
      skipped: sql`${dictionaryReferenceIndexRuns.skipped} + ${input.result.skipped}`,
      removed: sql`${dictionaryReferenceIndexRuns.removed} + ${input.result.removed}`,
      failed: sql`${dictionaryReferenceIndexRuns.failed} + ${input.result.failed}`,
      lastError: input.result.failures.at(-1)?.message ?? null,
      stoppedReason: input.result.stoppedReason ?? null,
      completedAt: status === 'completed' || status === 'paused' ? sql`now()` : null,
      updatedAt: sql`now()`,
    })
    .where(eq(dictionaryReferenceIndexRuns.runId, input.runId))
    .returning();

  return row ? serializeRun(row) : null;
}

export async function markDictionaryReferenceIndexRunStopped(input: {
  runId: string;
  status: Extract<DictionaryReferenceIndexRunStatus, 'failed' | 'stopped'>;
  reason: string;
}): Promise<void> {
  await db
    .update(dictionaryReferenceIndexRuns)
    .set({
      status: input.status,
      lastError: input.reason,
      stoppedReason: input.reason,
      completedAt: sql`now()`,
      updatedAt: sql`now()`,
    })
    .where(eq(dictionaryReferenceIndexRuns.runId, input.runId));
}

async function isDictionaryReferenceSourceQuarantined(input: {
  sourceId: string;
  sourceHash: string;
}): Promise<boolean> {
  const [row] = await db
    .select({ id: dictionaryReferenceIndexFailures.id })
    .from(dictionaryReferenceIndexFailures)
    .where(
      and(
        eq(dictionaryReferenceIndexFailures.sourceId, input.sourceId),
        eq(dictionaryReferenceIndexFailures.sourceHash, input.sourceHash),
        eq(dictionaryReferenceIndexFailures.embeddingModel, env.OLLAMA_EMBED_MODEL),
        eq(dictionaryReferenceIndexFailures.retryable, false),
        // Old NaN quarantines predate the latest fallback inputs, so let them retry once under the newer policy.
        or(
          sql`${dictionaryReferenceIndexFailures.errorCode} <> 'embedding_non_finite'`,
          ilike(dictionaryReferenceIndexFailures.errorMessage, '%raw_preserve%')
        )
      )
    )
    .limit(1);

  return Boolean(row);
}

async function recordDictionaryReferenceIndexFailure(input: {
  runId: string;
  sourceId: string;
  error: unknown;
}): Promise<{ code: string; retryable: boolean; infrastructure: boolean; message: string }> {
  const [source] = await db
    .select({
      id: lot51StringSources.id,
      sourceHash: lot51StringSources.sourceHash,
      instanceId: lot51StringSources.instanceId,
      instanceIdShort: lot51StringSources.instanceIdShort,
      pack: lot51StringSources.pack,
      locale: lot51StringSources.lang,
      value: lot51StringSources.value,
    })
    .from(lot51StringSources)
    .where(eq(lot51StringSources.id, input.sourceId))
    .limit(1);

  const classification = classifyDictionaryReferenceIndexError(input.error);
  const message = getErrorMessage(input.error);
  if (!source) {
    return { ...classification, message };
  }

  const embeddingInput = buildDictionaryEmbeddingInput({
    value: source.value,
    pack: source.pack,
    lang: source.locale,
  });
  const sourceHash = buildDictionaryReferenceSourceHash({
    sourceHash: source.sourceHash,
    rawTextHash: embeddingInput.rawTextHash,
    embeddingTextHash: embeddingInput.embeddingTextHash,
    pack: source.pack,
    locale: source.locale,
    embeddingModel: env.OLLAMA_EMBED_MODEL,
    embeddingInputVersion: embeddingInput.embeddingInputVersion,
  });
  const now = new Date();
  await db
    .insert(dictionaryReferenceIndexFailures)
    .values({
      runId: input.runId,
      sourceId: source.id,
      sourceHash,
      instanceId: source.instanceId,
      instanceIdShort: source.instanceIdShort,
      pack: source.pack,
      locale: source.locale,
      embeddingModel: env.OLLAMA_EMBED_MODEL,
      embeddingInputVersion: embeddingInput.embeddingInputVersion,
      sourceTextPreview: truncatePreview(source.value),
      embeddingTextPreview: truncatePreview(embeddingInput.embeddingText),
      sanitizerWarnings: embeddingInput.warnings,
      errorCode: classification.code,
      errorMessage: message,
      retryable: classification.retryable,
      attempts: 1,
      firstSeenAt: now,
      lastSeenAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [
        dictionaryReferenceIndexFailures.sourceId,
        dictionaryReferenceIndexFailures.embeddingModel,
        dictionaryReferenceIndexFailures.sourceHash,
      ],
      set: {
        runId: input.runId,
        embeddingInputVersion: embeddingInput.embeddingInputVersion,
        sourceTextPreview: truncatePreview(source.value),
        embeddingTextPreview: truncatePreview(embeddingInput.embeddingText),
        sanitizerWarnings: embeddingInput.warnings,
        errorCode: classification.code,
        errorMessage: message,
        retryable: classification.retryable,
        attempts: sql`${dictionaryReferenceIndexFailures.attempts} + 1`,
        lastSeenAt: now,
        updatedAt: now,
      },
    });

  return { ...classification, message };
}

export async function scheduleDictionaryReferenceSync(sourceId: string): Promise<void> {
  try {
    await queueDictionaryReferenceJob('sync', { sourceId });
  } catch (error) {
    console.error(`[DictionaryReference] Failed to queue sync for source ${sourceId}`, error);
  }
}

export async function scheduleDictionaryReferenceRemoval(sourceId: string): Promise<void> {
  try {
    await queueDictionaryReferenceJob('remove', { sourceId });
  } catch (error) {
    console.error(`[DictionaryReference] Failed to queue removal for source ${sourceId}`, error);
  }
}

type DictionaryReferenceQueueJobRecord = {
  id?: string | number | null;
  data?: Partial<DictionaryReferenceIndexJobData>;
  failedReason?: string | null;
  getState?: () => Promise<string>;
  remove?: () => Promise<void>;
};

async function getReindexQueueJobs(statuses: JobType[] = ['active', 'waiting', 'delayed']): Promise<DictionaryReferenceQueueJobRecord[]> {
  const queue = getDictionaryReferenceIndexQueue();
  const jobs = await queue.getJobs(statuses);
  return jobs
    .map((job) => job as DictionaryReferenceQueueJobRecord)
    .filter((job) => job.data?.action === 'reindex_all');
}

function getRunIdFromQueueJob(job: DictionaryReferenceQueueJobRecord): string | null {
  return getDictionaryReferenceReindexRunId({
    data: job.data,
    jobId: job.id === null || job.id === undefined ? null : String(job.id),
  });
}

function isBullMqStalledJobReason(reason: string | null | undefined): boolean {
  return /job stalled more than allowable limit/i.test(reason ?? '');
}

async function getStalledReindexFailureReason(runId: string): Promise<string | null> {
  const failedJobs = await getReindexQueueJobs(['failed']);
  const stalledJob = failedJobs.find((job) => (
    getRunIdFromQueueJob(job) === runId && isBullMqStalledJobReason(job.failedReason)
  ));

  return stalledJob?.failedReason ?? null;
}

async function getCurrentDictionaryReferenceReindexRunIds(): Promise<Set<string>> {
  const rows = await db
    .select({ runId: dictionaryReferenceIndexRuns.runId })
    .from(dictionaryReferenceIndexRuns)
    .where(inArray(dictionaryReferenceIndexRuns.status, ['queued', 'running', 'stopping']));

  return new Set(rows.map((row) => row.runId));
}

async function isStaleStopRequestedReindexJob(
  job: DictionaryReferenceQueueJobRecord,
  state: string,
  currentRunIds: Set<string>
): Promise<boolean> {
  if (state !== 'active') {
    return false;
  }

  const runId = getRunIdFromQueueJob(job);
  const jobId = job.id === null || job.id === undefined ? null : String(job.id);
  if (!runId || !jobId || currentRunIds.has(runId)) {
    return false;
  }

  const cancelRequest = await getJobCancellationRequest(DICTIONARY_REFERENCE_INDEX_QUEUE_NAME, jobId);
  return Boolean(cancelRequest);
}

export async function getDictionaryReferenceReindexQueueActivity(): Promise<DictionaryReferenceReindexQueueActivity> {
  const [jobs, currentRunIds] = await Promise.all([
    getReindexQueueJobs(['active', 'waiting', 'delayed']),
    getCurrentDictionaryReferenceReindexRunIds(),
  ]);
  const activity: DictionaryReferenceReindexQueueActivity = {
    activeJobs: 0,
    queuedJobs: 0,
    blockingActiveJobs: 0,
    blockingQueuedJobs: 0,
    stopRequestedActiveJobs: 0,
    staleStopRequestedActiveJobs: 0,
  };

  for (const job of jobs) {
    const state = job.getState ? await job.getState() : 'unknown';
    if (state === 'waiting' || state === 'delayed') {
      activity.queuedJobs += 1;
      activity.blockingQueuedJobs += 1;
      continue;
    }

    if (state !== 'active') {
      continue;
    }

    activity.activeJobs += 1;
    const jobId = job.id === null || job.id === undefined ? null : String(job.id);
    const cancelRequest = jobId
      ? await getJobCancellationRequest(DICTIONARY_REFERENCE_INDEX_QUEUE_NAME, jobId)
      : null;
    if (cancelRequest) {
      activity.stopRequestedActiveJobs += 1;
    }

    if (await isStaleStopRequestedReindexJob(job, state, currentRunIds)) {
      activity.staleStopRequestedActiveJobs += 1;
      continue;
    }

    activity.blockingActiveJobs += 1;
  }

  return activity;
}

export async function requestDictionaryReferenceReindexRunStop(runId: string): Promise<{
  runId: string;
  status: 'stopping' | 'stopped';
  activeJobsSignaled: number;
  queuedJobsRemoved: number;
  cancelRequest: Awaited<ReturnType<typeof requestJobCancellation>>;
  runCancelRequest: Awaited<ReturnType<typeof requestJobCancellation>>;
  run: DictionaryReferenceIndexRunSummary | null;
}> {
  try {
    const cleanRunId = runId.trim();
    if (!cleanRunId) {
      throw new AppError('runId is required to stop a dictionary reindex run.', 400, 'RUN_ID_REQUIRED');
    }

    const jobs = await getReindexQueueJobs(['active', 'waiting', 'delayed']);
    let activeJobsSignaled = 0;
    let queuedJobsRemoved = 0;
    let cancelRequest: Awaited<ReturnType<typeof requestJobCancellation>> | null = null;
    const runCancelJobId = getDictionaryReferenceReindexRunCancellationJobId(cleanRunId);
    const runCancelRequest = await requestJobCancellation({
      queueName: DICTIONARY_REFERENCE_INDEX_QUEUE_NAME,
      jobId: runCancelJobId,
      reason: 'Dictionary reference reindex run stop requested by user.',
    });

    for (const job of jobs) {
      if (getRunIdFromQueueJob(job) !== cleanRunId) continue;
      const jobId = job.id === null || job.id === undefined ? null : String(job.id);
      if (!jobId) continue;
      const state = job.getState ? await job.getState() : 'unknown';
      if ((state === 'waiting' || state === 'delayed') && job.remove) {
        await job.remove();
        await clearJobCancellation(DICTIONARY_REFERENCE_INDEX_QUEUE_NAME, jobId);
        queuedJobsRemoved += 1;
        continue;
      }

      if (state === 'active') {
        cancelRequest = await requestJobCancellation({
          queueName: DICTIONARY_REFERENCE_INDEX_QUEUE_NAME,
          jobId,
          reason: 'Dictionary reference reindex active batch stop requested by user.',
        });
        activeJobsSignaled += 1;
      }
    }

    const status = activeJobsSignaled > 0 ? 'stopping' : 'stopped';
    const [row] = await db
      .update(dictionaryReferenceIndexRuns)
      .set({
        status,
        stoppedReason:
          status === 'stopping'
            ? 'Dictionary reference reindex stop requested; waiting for active Docker worker batch to abort.'
            : 'Dictionary reference reindex stopped before another batch started.',
        lastError: null,
        completedAt: status === 'stopped' ? sql`now()` : null,
        updatedAt: sql`now()`,
      })
      .where(eq(dictionaryReferenceIndexRuns.runId, cleanRunId))
      .returning();

    return {
      runId: cleanRunId,
      status,
      activeJobsSignaled,
      queuedJobsRemoved,
      cancelRequest: cancelRequest ?? runCancelRequest,
      runCancelRequest,
      run: row ? serializeRun(row) : null,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new DatabaseError(`Failed to stop dictionary reference reindex run '${runId}'`, error);
  }
}

export async function resumeDictionaryReferenceReindexRun(input: {
  runId: string;
  limit?: number;
}): Promise<{
  job: unknown;
  run: DictionaryReferenceIndexRunSummary;
}> {
  const cleanRunId = input.runId.trim();
  if (!cleanRunId) {
    throw new AppError('runId is required to resume a dictionary reindex run.', 400, 'RUN_ID_REQUIRED');
  }

  await clearJobCancellation(
    DICTIONARY_REFERENCE_INDEX_QUEUE_NAME,
    getDictionaryReferenceReindexRunCancellationJobId(cleanRunId)
  );

  return scheduleDictionaryReferenceReindexAll({
    mode: 'resume',
    runId: cleanRunId,
    limit: input.limit,
  });
}

export async function scheduleDictionaryReferenceReindexAll(input: {
  limit?: number;
  mode?: 'new' | 'resume' | 'stale';
  runId?: string;
} = {}): Promise<{
  job: unknown;
  run: DictionaryReferenceIndexRunSummary;
}> {
  const existingReindexJob = await findRunningDictionaryReferenceReindexJob();
  if (existingReindexJob) {
    const data =
      existingReindexJob && typeof existingReindexJob === 'object' && 'data' in existingReindexJob
        ? (existingReindexJob as { data?: Partial<DictionaryReferenceIndexJobData> }).data
        : null;
    const jobId =
      existingReindexJob && typeof existingReindexJob === 'object' && 'id' in existingReindexJob
        ? (existingReindexJob as { id?: string | number | null }).id
        : null;
    const runningRunId = getDictionaryReferenceReindexRunId({ data, jobId });
    const runningRun =
      runningRunId ? await getDictionaryReferenceIndexRunById(runningRunId) : null;

    return {
      job: existingReindexJob,
      run:
        runningRun ??
        (await upsertDictionaryReferenceIndexRun({
          runId: runningRunId ?? `manual-${Date.now().toString(36)}`,
          status: 'queued',
          mode: 'resume',
          limit: normalizeLimit(input.limit, env.DICTIONARY_REFERENCE_REINDEX_BATCH_SIZE, 500),
        })),
    };
  }

  const limit = normalizeLimit(input.limit, env.DICTIONARY_REFERENCE_REINDEX_BATCH_SIZE, 500);
  const requestedMode = input.mode ?? 'new';
  const resumableRun =
    requestedMode === 'resume'
      ? input.runId
        ? await getDictionaryReferenceIndexRunById(input.runId)
        : await findLatestResumableDictionaryReferenceIndexRun()
      : null;
  const runId = resumableRun?.runId ?? input.runId ?? `manual-${Date.now().toString(36)}`;
  const cursor = requestedMode === 'resume' ? resumableRun?.cursor ?? null : null;
  const runMode =
    requestedMode === 'resume'
      ? (resumableRun?.mode === 'stale' ? 'stale' : 'new')
      : requestedMode;
  const run = await upsertDictionaryReferenceIndexRun({
    runId,
    status: 'queued',
    mode: runMode,
    cursor,
    limit,
  });
  const job = await queueDictionaryReferenceJob('reindex_all', {
    limit,
    runId,
    cursor: cursor ?? undefined,
    mode: runMode,
  });

  return { job, run };
}

function normalizeResetSourceIds(value: string[] | undefined): string[] {
  return Array.from(new Set((value ?? []).map((item) => item.trim()).filter(Boolean))).slice(0, 1000);
}

async function removeDictionaryReindexQueueJobs(statuses: JobType[]): Promise<number> {
  let removed = 0;
  const jobs = await getReindexQueueJobs(statuses);
  for (const job of jobs) {
    if (!job.remove) continue;
    await job.remove();
    if (job.id !== null && job.id !== undefined) {
      await clearJobCancellation(DICTIONARY_REFERENCE_INDEX_QUEUE_NAME, String(job.id));
    }
    removed += 1;
  }
  return removed;
}

export async function resetDictionaryReferenceVectorIndex(input: {
  scope: DictionaryReferenceResetScope;
  confirmation?: string;
  sourceIds?: string[];
  runId?: string;
  pack?: string;
  locale?: string;
  model?: string;
}): Promise<DictionaryReferenceResetResult> {
  try {
    const availability = await getDictionaryReferenceResetAvailability();
    if (!availability.canReset) {
      throw new AppError(
        `Dictionary vector reset is blocked: ${availability.blockers.join(' | ')}`,
        412,
        'PRECONDITION_FAILED'
      );
    }

    if (input.scope === 'all' && input.confirmation !== 'RESET_DICTIONARY_VECTOR_INDEX') {
      throw new AppError(
        'Full dictionary vector reset requires confirmation token RESET_DICTIONARY_VECTOR_INDEX.',
        400,
        'CONFIRMATION_REQUIRED'
      );
    }

    const sourceIds = normalizeResetSourceIds(input.sourceIds);
    let embeddingsDeleted = 0;
    let failuresDeleted = 0;
    let runsDeleted = 0;
    let queueJobsRemoved = 0;
    const model = input.model?.trim() || env.OLLAMA_EMBED_MODEL;
    if (!model && ['selected', 'pack', 'locale', 'model'].includes(input.scope)) {
      throw new AppError('This reset scope needs an embedding model: pass model or set OLLAMA_EMBED_MODEL.', 400, 'RESET_MODEL_REQUIRED');
    }

    if (input.scope === 'selected') {
      if (sourceIds.length === 0) {
        throw new AppError('Selected reset requires at least one sourceId.', 400, 'RESET_SCOPE_REQUIRED');
      }
      const embeddingRows = await db
        .delete(dictionaryReferenceEmbeddings)
        .where(
          and(
            inArray(dictionaryReferenceEmbeddings.sourceId, sourceIds),
            eq(dictionaryReferenceEmbeddings.embeddingModel, model)
          )
        )
        .returning({ id: dictionaryReferenceEmbeddings.id });
      embeddingsDeleted = embeddingRows.length;
      failuresDeleted = (
        await clearDictionaryReferenceIndexFailures({ sourceIds })
      ).removedCount;
    } else if (input.scope === 'run') {
      const runId = input.runId?.trim();
      if (!runId) {
        throw new AppError('Run reset requires runId.', 400, 'RESET_SCOPE_REQUIRED');
      }
      const failureRows = await db
        .delete(dictionaryReferenceIndexFailures)
        .where(eq(dictionaryReferenceIndexFailures.runId, runId))
        .returning({ id: dictionaryReferenceIndexFailures.id });
      failuresDeleted = failureRows.length;
      const runRows = await db
        .delete(dictionaryReferenceIndexRuns)
        .where(eq(dictionaryReferenceIndexRuns.runId, runId))
        .returning({ id: dictionaryReferenceIndexRuns.id });
      runsDeleted = runRows.length;
    } else if (input.scope === 'pack') {
      const pack = input.pack?.trim();
      if (!pack) {
        throw new AppError('Pack reset requires pack.', 400, 'RESET_SCOPE_REQUIRED');
      }
      const embeddingRows = await db
        .delete(dictionaryReferenceEmbeddings)
        .where(
          and(
            eq(dictionaryReferenceEmbeddings.pack, pack),
            eq(dictionaryReferenceEmbeddings.embeddingModel, model)
          )
        )
        .returning({ id: dictionaryReferenceEmbeddings.id });
      embeddingsDeleted = embeddingRows.length;
      failuresDeleted = (
        await clearDictionaryReferenceIndexFailures({ pack })
      ).removedCount;
    } else if (input.scope === 'locale') {
      const locale = input.locale?.trim();
      if (!locale) {
        throw new AppError('Locale reset requires locale.', 400, 'RESET_SCOPE_REQUIRED');
      }
      const embeddingRows = await db
        .delete(dictionaryReferenceEmbeddings)
        .where(
          and(
            eq(dictionaryReferenceEmbeddings.locale, locale),
            eq(dictionaryReferenceEmbeddings.embeddingModel, model)
          )
        )
        .returning({ id: dictionaryReferenceEmbeddings.id });
      embeddingsDeleted = embeddingRows.length;
      failuresDeleted = (
        await clearDictionaryReferenceIndexFailures({ locale })
      ).removedCount;
    } else if (input.scope === 'model') {
      const embeddingRows = await db
        .delete(dictionaryReferenceEmbeddings)
        .where(eq(dictionaryReferenceEmbeddings.embeddingModel, model))
        .returning({ id: dictionaryReferenceEmbeddings.id });
      embeddingsDeleted = embeddingRows.length;
      const failureRows = await db
        .delete(dictionaryReferenceIndexFailures)
        .where(eq(dictionaryReferenceIndexFailures.embeddingModel, model))
        .returning({ id: dictionaryReferenceIndexFailures.id });
      failuresDeleted = failureRows.length;
    } else {
      queueJobsRemoved = await removeDictionaryReindexQueueJobs(['waiting', 'delayed', 'completed', 'failed']);
      const embeddingRows = await db
        .delete(dictionaryReferenceEmbeddings)
        .returning({ id: dictionaryReferenceEmbeddings.id });
      embeddingsDeleted = embeddingRows.length;
      const failureRows = await db
        .delete(dictionaryReferenceIndexFailures)
        .returning({ id: dictionaryReferenceIndexFailures.id });
      failuresDeleted = failureRows.length;
      const runRows = await db
        .delete(dictionaryReferenceIndexRuns)
        .returning({ id: dictionaryReferenceIndexRuns.id });
      runsDeleted = runRows.length;
    }

    return {
      scope: input.scope,
      embeddingsDeleted,
      failuresDeleted,
      runsDeleted,
      queueJobsRemoved,
      resetAvailability: await getDictionaryReferenceResetAvailability(),
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new DatabaseError('Failed to reset dictionary reference vector index data', error);
  }
}

export async function getDictionaryReferenceIndexStatus(): Promise<DictionaryReferenceIndexStatus> {
  try {
    const vectorLocaleConfig = getDictionaryReferenceVectorLocaleConfig();
    const dictionaryLocaleFilter = vectorLocaleConfig.isAllLocaleVectorIndex
      ? undefined
      : inArray(lot51StringSources.lang, vectorLocaleConfig.locales);
    const embeddingLocaleFilter = vectorLocaleConfig.isAllLocaleVectorIndex
      ? undefined
      : inArray(dictionaryReferenceEmbeddings.locale, vectorLocaleConfig.locales);

    const currentEmbeddingFilter = and(
      eq(dictionaryReferenceEmbeddings.embeddingModel, env.OLLAMA_EMBED_MODEL),
      embeddingLocaleFilter,
      getCurrentEmbeddingVersionFilter()
    );
    const modelEmbeddingFilter = and(
      eq(dictionaryReferenceEmbeddings.embeddingModel, env.OLLAMA_EMBED_MODEL),
      embeddingLocaleFilter
    );
    const staleEmbeddingFilter = and(
      eq(dictionaryReferenceEmbeddings.embeddingModel, env.OLLAMA_EMBED_MODEL),
      embeddingLocaleFilter,
      sql`coalesce(${dictionaryReferenceEmbeddings.embeddingInputVersion}, '') <> ${DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION}`
    );

    const [
      [totalDictionaryCount],
      [dictionaryCount],
      [allEmbeddingCount],
      [currentEmbeddingCount],
      [staleEmbeddingCount],
      [legacyEmbeddingCount],
      sourceLocales,
      sourcePacks,
      embeddingLocales,
      embeddingPacks,
      versionRows,
    ] = await Promise.all([
      db.select({ total: count() }).from(lot51StringSources),
      db.select({ total: count() }).from(lot51StringSources).where(dictionaryLocaleFilter),
      db
        .select({
          total: count(),
          indexedSources: sql<number>`count(distinct ${dictionaryReferenceEmbeddings.sourceId})::int`,
        })
        .from(dictionaryReferenceEmbeddings)
        .where(modelEmbeddingFilter),
      db
        .select({
          total: count(),
          indexedSources: sql<number>`count(distinct ${dictionaryReferenceEmbeddings.sourceId})::int`,
        })
        .from(dictionaryReferenceEmbeddings)
        .where(currentEmbeddingFilter),
      db
        .select({
          total: count(),
          indexedSources: sql<number>`count(distinct ${dictionaryReferenceEmbeddings.sourceId})::int`,
        })
        .from(dictionaryReferenceEmbeddings)
        .where(staleEmbeddingFilter),
      db
        .select({ total: count() })
        .from(dictionaryReferenceEmbeddings)
        .where(
          and(
            eq(dictionaryReferenceEmbeddings.embeddingModel, env.OLLAMA_EMBED_MODEL),
            embeddingLocaleFilter,
            isNull(dictionaryReferenceEmbeddings.embeddingInputVersion)
          )
        ),
      db
        .select({
          key: lot51StringSources.lang,
          dictionaryRows: count(),
        })
        .from(lot51StringSources)
        .where(dictionaryLocaleFilter)
        .groupBy(lot51StringSources.lang),
      db
        .select({
          key: lot51StringSources.pack,
          dictionaryRows: count(),
        })
        .from(lot51StringSources)
        .where(dictionaryLocaleFilter)
        .groupBy(lot51StringSources.pack),
      db
        .select({
          key: dictionaryReferenceEmbeddings.locale,
          embeddingRows: count(),
          indexedSources: sql<number>`count(distinct ${dictionaryReferenceEmbeddings.sourceId})::int`,
        })
        .from(dictionaryReferenceEmbeddings)
        .where(currentEmbeddingFilter)
        .groupBy(dictionaryReferenceEmbeddings.locale),
      db
        .select({
          key: dictionaryReferenceEmbeddings.pack,
          embeddingRows: count(),
          indexedSources: sql<number>`count(distinct ${dictionaryReferenceEmbeddings.sourceId})::int`,
        })
        .from(dictionaryReferenceEmbeddings)
        .where(currentEmbeddingFilter)
        .groupBy(dictionaryReferenceEmbeddings.pack),
      db
        .select({
          key: sql<string>`coalesce(${dictionaryReferenceEmbeddings.embeddingInputVersion}, 'legacy/unknown')`,
          embeddingRows: count(),
          indexedSources: sql<number>`count(distinct ${dictionaryReferenceEmbeddings.sourceId})::int`,
        })
        .from(dictionaryReferenceEmbeddings)
        .where(modelEmbeddingFilter)
        .groupBy(sql`coalesce(${dictionaryReferenceEmbeddings.embeddingInputVersion}, 'legacy/unknown')`)
        .orderBy(sql`count(*) desc`),
    ]);

    const totalDictionaryRows = Number(totalDictionaryCount?.total ?? 0);
    const dictionaryRows = Number(dictionaryCount?.total ?? 0);
    const embeddingRows = Number(allEmbeddingCount?.total ?? 0);
    const indexedSources = Number(currentEmbeddingCount?.indexedSources ?? 0);
    const currentEmbeddingRows = Number(currentEmbeddingCount?.total ?? 0);
    const staleSources = Number(staleEmbeddingCount?.indexedSources ?? 0);
    const staleEmbeddingRows = Number(staleEmbeddingCount?.total ?? 0);
    const legacyEmbeddingRows = Number(legacyEmbeddingCount?.total ?? 0);
    const missingSources = Math.max(0, dictionaryRows - indexedSources);
    const coveragePercent =
      dictionaryRows === 0 ? 100 : Math.min(100, Math.round((indexedSources / dictionaryRows) * 10000) / 100);
    const byVersion = versionRows.map((row) => ({
      key: row.key,
      embeddingRows: Number(row.embeddingRows ?? 0),
      indexedSources: Number(row.indexedSources ?? 0),
      isCurrent: row.key === DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION,
    }));

    return {
      totalDictionaryRows,
      dictionaryRows,
      embeddingRows,
      indexedSources,
      missingSources,
      coveragePercent,
      embeddingModel: env.OLLAMA_EMBED_MODEL,
      vectorLocales: vectorLocaleConfig.isAllLocaleVectorIndex ? ['all'] : vectorLocaleConfig.locales,
      isAllLocaleVectorIndex: vectorLocaleConfig.isAllLocaleVectorIndex,
      isVectorReady: dictionaryRows > 0 && missingSources === 0,
      byLocale: mergeDictionaryReferenceCoverage(sourceLocales, embeddingLocales),
      byPack: mergeDictionaryReferenceCoverage(sourcePacks, embeddingPacks),
      embeddingInputVersion: DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION,
      currentIndexedSources: indexedSources,
      staleSources,
      byVersion,
      sanitizerSummary: {
        currentVersion: DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION,
        currentIndexedSources: indexedSources,
        currentEmbeddingRows,
        staleSources,
        staleEmbeddingRows,
        legacyEmbeddingRows,
        currentCoveragePercent: coveragePercent,
      },
    };
  } catch (error) {
    throw new DatabaseError('Failed to read dictionary reference index status', error);
  }
}

async function getDictionaryReferenceEffectiveProgress(input?: {
  latestRun?: DictionaryReferenceIndexRunSummary | null;
  status?: DictionaryReferenceIndexStatus;
}): Promise<DictionaryReferenceEffectiveProgress> {
  const [status, [quarantinedRow], [retryableRow], [lowInformationRow]] = await Promise.all([
    input?.status ?? getDictionaryReferenceIndexStatus(),
    db
      .select({
        total: sql<number>`count(distinct ${dictionaryReferenceIndexFailures.sourceId})::int`,
      })
      .from(dictionaryReferenceIndexFailures)
      .where(
        and(
          eq(dictionaryReferenceIndexFailures.embeddingModel, env.OLLAMA_EMBED_MODEL),
          eq(dictionaryReferenceIndexFailures.retryable, false)
        )
      ),
    db
      .select({
        total: sql<number>`count(distinct ${dictionaryReferenceIndexFailures.sourceId})::int`,
      })
      .from(dictionaryReferenceIndexFailures)
      .where(
        and(
          eq(dictionaryReferenceIndexFailures.embeddingModel, env.OLLAMA_EMBED_MODEL),
          eq(dictionaryReferenceIndexFailures.retryable, true)
        )
      ),
    db
      .select({
        total: sql<number>`count(distinct ${dictionaryReferenceIndexFailures.sourceId})::int`,
      })
      .from(dictionaryReferenceIndexFailures)
      .where(
        and(
          eq(dictionaryReferenceIndexFailures.embeddingModel, env.OLLAMA_EMBED_MODEL),
          eq(dictionaryReferenceIndexFailures.errorCode, 'skipped_low_information')
        )
      ),
  ]);
  const latestRun = input?.latestRun ?? null;
  const quarantinedSources = Number(quarantinedRow?.total ?? 0);
  const retryableFailureSources = Number(retryableRow?.total ?? 0);
  const lowInformationSources = Number(lowInformationRow?.total ?? 0);
  const skippedRunSources = Number(latestRun?.skipped ?? 0);
  const effectiveSkippedSources = Math.max(lowInformationSources, skippedRunSources);
  const processedEffective = Math.min(
    status.dictionaryRows,
    status.indexedSources + quarantinedSources + effectiveSkippedSources + Number(latestRun?.removed ?? 0)
  );
  const pendingSources = Math.max(0, status.dictionaryRows - processedEffective);

  return {
    totalIndexableSources: status.dictionaryRows,
    indexedSources: status.indexedSources,
    quarantinedSources,
    retryableFailureSources,
    lowInformationSources,
    skippedRunSources,
    removedRunSources: Number(latestRun?.removed ?? 0),
    failedRunSources: Number(latestRun?.failed ?? 0),
    processedEffective,
    pendingSources,
    coveragePercent: status.coveragePercent,
    effectiveProcessedPercent:
      status.dictionaryRows === 0
        ? 100
        : Math.min(100, Math.round((processedEffective / status.dictionaryRows) * 10000) / 100),
  };
}

async function getDictionaryReferenceResetAvailability(): Promise<DictionaryReferenceResetAvailability> {
  const blockers: string[] = [];
  let activity: DictionaryReferenceReindexQueueActivity = {
    activeJobs: 0,
    queuedJobs: 0,
    blockingActiveJobs: 0,
    blockingQueuedJobs: 0,
    stopRequestedActiveJobs: 0,
    staleStopRequestedActiveJobs: 0,
  };

  try {
    activity = await getDictionaryReferenceReindexQueueActivity();
  } catch (error) {
    blockers.push(`Could not inspect dictionary queue: ${getErrorMessage(error)}`);
  }

  if (activity.blockingActiveJobs > 0 || activity.blockingQueuedJobs > 0) {
    blockers.push(
      `Dictionary reindex queue is busy: ${activity.blockingActiveJobs} active, ${activity.blockingQueuedJobs} queued.`
    );
  }

  return {
    canReset: blockers.length === 0,
    blockers,
    activeJobs: activity.blockingActiveJobs,
    queuedJobs: activity.blockingQueuedJobs,
    staleActiveJobs: activity.staleStopRequestedActiveJobs,
    stopRequestedActiveJobs: activity.stopRequestedActiveJobs,
  };
}

export async function getDictionaryReferenceIndexOperationalStatus(): Promise<DictionaryReferenceIndexOperationalStatus> {
  try {
    const [recentRows, currentRows, resumableRows, failureSummary, resetAvailability] = await Promise.all([
      db
        .select()
        .from(dictionaryReferenceIndexRuns)
        .orderBy(desc(dictionaryReferenceIndexRuns.updatedAt), desc(dictionaryReferenceIndexRuns.id))
        .limit(10),
      db
        .select()
        .from(dictionaryReferenceIndexRuns)
        .where(inArray(dictionaryReferenceIndexRuns.status, ['queued', 'running', 'stopping']))
        .orderBy(desc(dictionaryReferenceIndexRuns.updatedAt), desc(dictionaryReferenceIndexRuns.id))
        .limit(1),
      db
        .select()
        .from(dictionaryReferenceIndexRuns)
        .where(inArray(dictionaryReferenceIndexRuns.status, ['paused', 'failed', 'stopped']))
        .orderBy(desc(dictionaryReferenceIndexRuns.updatedAt), desc(dictionaryReferenceIndexRuns.id))
        .limit(1),
      getDictionaryReferenceIndexFailureSummary(),
      getDictionaryReferenceResetAvailability(),
    ]);

    const currentRunRow = currentRows[0] ?? null;
    if (currentRunRow && resetAvailability.activeJobs === 0 && resetAvailability.queuedJobs === 0) {
      const stalledReason = await getStalledReindexFailureReason(currentRunRow.runId).catch((error) => {
        console.warn(
          `[DictionaryReference] Failed to inspect stalled reindex failures for run ${currentRunRow.runId}.`,
          error
        );
        return null;
      });

      if (stalledReason) {
        await markDictionaryReferenceIndexRunStopped({
          runId: currentRunRow.runId,
          status: 'failed',
          reason: stalledReason,
        });
        return getDictionaryReferenceIndexOperationalStatus();
      }
    }

    const recentRuns = recentRows.map(serializeRun);
    const latestRun = recentRuns[0] ?? null;
    return {
      latestRun,
      currentRun: currentRows[0] ? serializeRun(currentRows[0]) : null,
      resumableRun: resumableRows[0] ? serializeRun(resumableRows[0]) : null,
      recentRuns,
      failureSummary,
      effectiveProgress: await getDictionaryReferenceEffectiveProgress({ latestRun }),
      resetAvailability,
    };
  } catch (error) {
    throw new DatabaseError('Failed to read dictionary reference index run status', error);
  }
}

async function getDictionaryReferenceIndexFailureSummary(): Promise<DictionaryReferenceIndexFailureSummary> {
  const [
    [totalRow],
    [retryableRow],
    [quarantinedRow],
    recentRows,
    byErrorRows,
  ] = await Promise.all([
    db.select({ total: count() }).from(dictionaryReferenceIndexFailures),
    db
      .select({ total: count() })
      .from(dictionaryReferenceIndexFailures)
      .where(eq(dictionaryReferenceIndexFailures.retryable, true)),
    db
      .select({ total: count() })
      .from(dictionaryReferenceIndexFailures)
      .where(eq(dictionaryReferenceIndexFailures.retryable, false)),
    db
      .select({
        sourceId: dictionaryReferenceIndexFailures.sourceId,
        runId: dictionaryReferenceIndexFailures.runId,
        locale: dictionaryReferenceIndexFailures.locale,
        pack: dictionaryReferenceIndexFailures.pack,
        errorCode: dictionaryReferenceIndexFailures.errorCode,
        errorMessage: dictionaryReferenceIndexFailures.errorMessage,
        retryable: dictionaryReferenceIndexFailures.retryable,
        attempts: dictionaryReferenceIndexFailures.attempts,
        lastSeenAt: dictionaryReferenceIndexFailures.lastSeenAt,
        sourceTextPreview: dictionaryReferenceIndexFailures.sourceTextPreview,
        embeddingTextPreview: dictionaryReferenceIndexFailures.embeddingTextPreview,
        embeddingInputVersion: dictionaryReferenceIndexFailures.embeddingInputVersion,
        sanitizerWarnings: dictionaryReferenceIndexFailures.sanitizerWarnings,
      })
      .from(dictionaryReferenceIndexFailures)
      .orderBy(desc(dictionaryReferenceIndexFailures.lastSeenAt), desc(dictionaryReferenceIndexFailures.id))
      .limit(10),
    db
      .select({
        errorCode: dictionaryReferenceIndexFailures.errorCode,
        total: count(),
      })
      .from(dictionaryReferenceIndexFailures)
      .groupBy(dictionaryReferenceIndexFailures.errorCode)
      .orderBy(sql`count(*) desc`),
  ]);

  return {
    totalFailures: Number(totalRow?.total ?? 0),
    retryableFailures: Number(retryableRow?.total ?? 0),
    quarantinedFailures: Number(quarantinedRow?.total ?? 0),
    recentFailures: recentRows.map((row) => ({
      sourceId: row.sourceId,
      runId: row.runId,
      locale: row.locale,
      pack: row.pack,
      errorCode: row.errorCode,
      errorMessage: row.errorMessage,
      retryable: row.retryable,
      attempts: Number(row.attempts ?? 0),
      lastSeenAt: row.lastSeenAt.toISOString(),
      sourceTextPreview: row.sourceTextPreview,
      embeddingTextPreview: row.embeddingTextPreview,
      embeddingInputVersion: row.embeddingInputVersion,
      sanitizerWarnings: row.sanitizerWarnings ?? [],
    })),
    byErrorCode: byErrorRows.map((row) => ({
      errorCode: row.errorCode,
      count: Number(row.total ?? 0),
    })),
  };
}

function normalizeFailureLimit(limit?: number): number {
  if (!limit || Number.isNaN(limit) || limit < 1) return 50;
  return Math.min(Math.floor(limit), 500);
}

function buildFailureFilters(input: DictionaryReferenceIndexFailureFilter = {}): SQL<unknown> | undefined {
  const filters: Array<SQL<unknown>> = [];
  if (input.sourceIds?.length) {
    filters.push(inArray(dictionaryReferenceIndexFailures.sourceId, input.sourceIds));
  }
  if (input.runId) {
    filters.push(eq(dictionaryReferenceIndexFailures.runId, input.runId));
  }
  if (input.locale) {
    filters.push(eq(dictionaryReferenceIndexFailures.locale, input.locale));
  }
  if (input.pack) {
    filters.push(eq(dictionaryReferenceIndexFailures.pack, input.pack));
  }
  if (input.errorCode) {
    filters.push(eq(dictionaryReferenceIndexFailures.errorCode, input.errorCode));
  }
  if (typeof input.retryable === 'boolean') {
    filters.push(eq(dictionaryReferenceIndexFailures.retryable, input.retryable));
  }

  return filters.length > 0 ? and(...filters) : undefined;
}

function serializeFailureListItem(row: {
  id: number;
  sourceId: string;
  runId: string;
  sourceHash: string;
  instanceId: string;
  instanceIdShort: string;
  locale: string;
  pack: string;
  embeddingModel: string;
  errorCode: string;
  errorMessage: string;
  retryable: boolean;
  attempts: number;
  firstSeenAt: Date;
  lastSeenAt: Date;
  sourceText: string | null;
  sourceTextPreview: string | null;
  embeddingTextPreview: string | null;
  embeddingInputVersion: string | null;
  sanitizerWarnings: string[] | null;
}): DictionaryReferenceIndexFailureListItem {
  const preview = row.sourceText
    ? getDictionaryEmbeddingInputPreview({
        value: row.sourceText,
        pack: row.pack,
        lang: row.locale,
      })
    : null;

  return {
    id: row.id,
    sourceId: row.sourceId,
    runId: row.runId,
    sourceHash: row.sourceHash,
    instanceId: row.instanceId,
    instanceIdShort: row.instanceIdShort,
    locale: row.locale,
    pack: row.pack,
    embeddingModel: row.embeddingModel,
    errorCode: row.errorCode,
    errorMessage: row.errorMessage,
    retryable: row.retryable,
    attempts: Number(row.attempts ?? 0),
    firstSeenAt: row.firstSeenAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
    sourceText: row.sourceText,
    sourceTextPreview: row.sourceTextPreview,
    embeddingTextPreview: row.embeddingTextPreview,
    embeddingInputVersion: row.embeddingInputVersion,
    sanitizerWarnings: row.sanitizerWarnings ?? [],
    sanitizedPreview: preview?.sanitized ?? null,
    embeddingInputPreview: preview
      ? {
          full: preview.full,
          compact: preview.compact,
          minimal: preview.minimal,
          embeddingText: preview.embeddingText,
          sanitizedText: preview.sanitized,
          embeddingInputVersion: preview.embeddingInputVersion,
          warnings: preview.warnings,
          lowInformation: preview.lowInformation,
          reason: preview.reason,
        }
      : null,
  };
}

export async function listDictionaryReferenceIndexFailures(
  input: DictionaryReferenceIndexFailureFilter = {}
): Promise<{
  failures: DictionaryReferenceIndexFailureListItem[];
  total: number;
  limit: number;
  filters: DictionaryReferenceIndexFailureFilter;
}> {
  try {
    const limit = normalizeFailureLimit(input.limit);
    const whereExpr = buildFailureFilters(input);
    const [[totalRow], rows] = await Promise.all([
      db.select({ total: count() }).from(dictionaryReferenceIndexFailures).where(whereExpr),
      db
        .select({
          id: dictionaryReferenceIndexFailures.id,
          sourceId: dictionaryReferenceIndexFailures.sourceId,
          runId: dictionaryReferenceIndexFailures.runId,
          sourceHash: dictionaryReferenceIndexFailures.sourceHash,
          instanceId: dictionaryReferenceIndexFailures.instanceId,
          instanceIdShort: dictionaryReferenceIndexFailures.instanceIdShort,
          locale: dictionaryReferenceIndexFailures.locale,
          pack: dictionaryReferenceIndexFailures.pack,
          embeddingModel: dictionaryReferenceIndexFailures.embeddingModel,
          errorCode: dictionaryReferenceIndexFailures.errorCode,
          errorMessage: dictionaryReferenceIndexFailures.errorMessage,
          retryable: dictionaryReferenceIndexFailures.retryable,
          attempts: dictionaryReferenceIndexFailures.attempts,
          firstSeenAt: dictionaryReferenceIndexFailures.firstSeenAt,
          lastSeenAt: dictionaryReferenceIndexFailures.lastSeenAt,
          sourceTextPreview: dictionaryReferenceIndexFailures.sourceTextPreview,
          embeddingTextPreview: dictionaryReferenceIndexFailures.embeddingTextPreview,
          embeddingInputVersion: dictionaryReferenceIndexFailures.embeddingInputVersion,
          sanitizerWarnings: dictionaryReferenceIndexFailures.sanitizerWarnings,
          sourceText: lot51StringSources.value,
        })
        .from(dictionaryReferenceIndexFailures)
        .leftJoin(lot51StringSources, eq(dictionaryReferenceIndexFailures.sourceId, lot51StringSources.id))
        .where(whereExpr)
        .orderBy(desc(dictionaryReferenceIndexFailures.lastSeenAt), desc(dictionaryReferenceIndexFailures.id))
        .limit(limit),
    ]);

    return {
      failures: rows.map(serializeFailureListItem),
      total: Number(totalRow?.total ?? 0),
      limit,
      filters: input,
    };
  } catch (error) {
    throw new DatabaseError('Failed to list dictionary reference index failures', error);
  }
}

export async function clearDictionaryReferenceIndexFailures(
  input: DictionaryReferenceIndexFailureFilter = {}
): Promise<{
  removedCount: number;
  removedSourceIds: string[];
  failureSummary: DictionaryReferenceIndexFailureSummary;
}> {
  try {
    const whereExpr = buildFailureFilters(input);
    if (!whereExpr) {
      throw new AppError('Refusing to clear dictionary failures without a scope filter.', 400, 'RESET_SCOPE_REQUIRED');
    }

    const removed = await db
      .delete(dictionaryReferenceIndexFailures)
      .where(whereExpr)
      .returning({ sourceId: dictionaryReferenceIndexFailures.sourceId });

    return {
      removedCount: removed.length,
      removedSourceIds: Array.from(new Set(removed.map((row) => row.sourceId))),
      failureSummary: await getDictionaryReferenceIndexFailureSummary(),
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new DatabaseError('Failed to clear dictionary reference index failures', error);
  }
}

export async function retryDictionaryReferenceIndexFailures(
  input: DictionaryReferenceIndexFailureFilter = {}
): Promise<{
  clearedCount: number;
  queuedCount: number;
  sourceIds: string[];
  failureSummary: DictionaryReferenceIndexFailureSummary;
}> {
  try {
    const whereExpr = buildFailureFilters(input);
    if (!whereExpr) {
      throw new AppError('Refusing to retry dictionary failures without a scope filter.', 400, 'RESET_SCOPE_REQUIRED');
    }

    const failures = await db
      .select({ sourceId: dictionaryReferenceIndexFailures.sourceId })
      .from(dictionaryReferenceIndexFailures)
      .where(whereExpr)
      .limit(normalizeFailureLimit(input.limit));
    const sourceIds = Array.from(new Set(failures.map((row) => row.sourceId)));
    if (sourceIds.length === 0) {
      return {
        clearedCount: 0,
        queuedCount: 0,
        sourceIds: [],
        failureSummary: await getDictionaryReferenceIndexFailureSummary(),
      };
    }

    const clearResult = await clearDictionaryReferenceIndexFailures({ sourceIds });
    for (const sourceId of sourceIds) {
      await queueDictionaryReferenceJob('sync', { sourceId });
    }

    return {
      clearedCount: clearResult.removedCount,
      queuedCount: sourceIds.length,
      sourceIds,
      failureSummary: await getDictionaryReferenceIndexFailureSummary(),
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new DatabaseError('Failed to retry dictionary reference index failures', error);
  }
}

function mergeDictionaryReferenceCoverage(
  sourceRows: Array<{ key: string; dictionaryRows: number }>,
  embeddingRows: Array<{ key: string; embeddingRows: number; indexedSources: number }>
): DictionaryReferenceCoverageBreakdown[] {
  const embeddingByKey = new Map(
    embeddingRows.map((row) => [
      row.key,
      {
        embeddingRows: Number(row.embeddingRows ?? 0),
        indexedSources: Number(row.indexedSources ?? 0),
      },
    ])
  );

  return sourceRows
    .map((row) => {
      const dictionaryRows = Number(row.dictionaryRows ?? 0);
      const embedding = embeddingByKey.get(row.key) ?? { embeddingRows: 0, indexedSources: 0 };
      const missingSources = Math.max(0, dictionaryRows - embedding.indexedSources);
      const coveragePercent =
        dictionaryRows === 0 ? 100 : Math.min(100, Math.round((embedding.indexedSources / dictionaryRows) * 10000) / 100);

      return {
        key: row.key,
        dictionaryRows,
        embeddingRows: embedding.embeddingRows,
        indexedSources: embedding.indexedSources,
        missingSources,
        coveragePercent,
      };
    })
    .sort((a, b) => b.dictionaryRows - a.dictionaryRows || a.key.localeCompare(b.key));
}

export async function removeDictionaryReferenceBySourceId(sourceId: string): Promise<void> {
  try {
    await db
      .delete(dictionaryReferenceEmbeddings)
      .where(eq(dictionaryReferenceEmbeddings.sourceId, sourceId));
  } catch (error) {
    throw new DatabaseError(`Failed to remove dictionary reference embedding for source ${sourceId}`, error);
  }
}

export async function syncDictionaryReferenceForSource(
  sourceId: string,
  options: DictionaryReferenceIndexCancellationOptions = {}
): Promise<{
  action: 'indexed' | 'removed' | 'skipped';
}> {
  try {
    await assertDictionaryReferenceIndexNotCancelled(options);
    const [source] = await db
      .select({
        id: lot51StringSources.id,
        instanceId: lot51StringSources.instanceId,
        instanceIdShort: lot51StringSources.instanceIdShort,
        value: lot51StringSources.value,
        pack: lot51StringSources.pack,
        lang: lot51StringSources.lang,
        sourceHash: lot51StringSources.sourceHash,
        sourceLifecycle: lot51StringSources.sourceLifecycle,
      })
      .from(lot51StringSources)
      .where(eq(lot51StringSources.id, sourceId))
      .limit(1);

    if (!source || source.value.trim().length === 0 || source.sourceLifecycle === 'missing') {
      await removeDictionaryReferenceBySourceId(sourceId);
      return { action: 'removed' };
    }

    if (!shouldVectorIndexDictionaryReferenceLocale(source.lang)) {
      await removeDictionaryReferenceBySourceId(sourceId);
      return { action: 'removed' };
    }

    const embeddingInput = buildDictionaryEmbeddingInput(source);
    const sourceHash = buildDictionaryReferenceSourceHash({
      sourceHash: source.sourceHash,
      rawTextHash: embeddingInput.rawTextHash,
      embeddingTextHash: embeddingInput.embeddingTextHash,
      pack: source.pack,
      locale: source.lang,
      embeddingModel: env.OLLAMA_EMBED_MODEL,
      embeddingInputVersion: embeddingInput.embeddingInputVersion,
    });

    const [existing] = await db
      .select({
        id: dictionaryReferenceEmbeddings.id,
        sourceHash: dictionaryReferenceEmbeddings.sourceHash,
      })
      .from(dictionaryReferenceEmbeddings)
      .where(
        and(
          eq(dictionaryReferenceEmbeddings.sourceId, sourceId),
          eq(dictionaryReferenceEmbeddings.embeddingModel, env.OLLAMA_EMBED_MODEL)
        )
      )
      .limit(1);

    if (existing?.sourceHash === sourceHash) {
      return { action: 'skipped' };
    }

    if (embeddingInput.lowInformation) {
      await removeDictionaryReferenceBySourceId(sourceId);
      return { action: 'skipped' };
    }

    let embeddingResult: DictionaryReferenceEmbeddingResult;
    try {
      embeddingResult = await embedDictionaryReferenceText(embeddingInput, options);
    } catch (error) {
      if (options.signal?.aborted || isJobCancellationError(error)) {
        await assertDictionaryReferenceIndexNotCancelled(options);
        throw error;
      }

      if (isRecoverableSourceEmbeddingError(error)) {
        await removeDictionaryReferenceBySourceId(sourceId);
        if (options.runId) {
          await recordDictionaryReferenceIndexFailure({
            runId: options.runId,
            sourceId,
            error,
          });
        }
        console.warn(
          `[DictionaryReference] Source ${sourceId} will use lexical-only fallback because Ollama returned a non-finite embedding.`
        );
        return { action: 'skipped' };
      }

      throw error;
    }
    validateDictionaryEmbeddingVector(sourceId, embeddingResult.embedding);
    await assertDictionaryReferenceIndexNotCancelled(options);
    const now = new Date();

    await db
      .insert(dictionaryReferenceEmbeddings)
      .values({
        sourceId,
        instanceId: source.instanceId,
        instanceIdShort: source.instanceIdShort,
        pack: source.pack,
        locale: source.lang,
        text: source.value,
        embedding: embeddingResult.embedding,
        embeddingModel: env.OLLAMA_EMBED_MODEL,
        embeddingInputVersion: embeddingInput.embeddingInputVersion,
        embeddingText: embeddingResult.embeddingText,
        embeddingTextHash: embeddingResult.embeddingTextHash,
        sanitizerWarnings: embeddingResult.warnings,
        sourceHash,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [dictionaryReferenceEmbeddings.sourceId, dictionaryReferenceEmbeddings.embeddingModel],
        set: {
          instanceId: source.instanceId,
          instanceIdShort: source.instanceIdShort,
          pack: source.pack,
          locale: source.lang,
          text: source.value,
          embedding: embeddingResult.embedding,
          embeddingInputVersion: embeddingInput.embeddingInputVersion,
          embeddingText: embeddingResult.embeddingText,
          embeddingTextHash: embeddingResult.embeddingTextHash,
          sanitizerWarnings: embeddingResult.warnings,
          sourceHash,
          updatedAt: now,
        },
      });

    await db
      .delete(dictionaryReferenceIndexFailures)
      .where(
        and(
          eq(dictionaryReferenceIndexFailures.sourceId, sourceId),
          eq(dictionaryReferenceIndexFailures.embeddingModel, env.OLLAMA_EMBED_MODEL)
        )
      )
      .catch((error) => {
        console.warn(`[DictionaryReference] Indexed source ${sourceId}, but failed to clear old failure records.`, error);
      });

    return { action: 'indexed' };
  } catch (error) {
    if (options.signal?.aborted || isJobCancellationError(error)) {
      await assertDictionaryReferenceIndexNotCancelled(options);
      throw error;
    }
    throw new DatabaseError(`Failed to sync dictionary reference embedding for source ${sourceId}`, error);
  }
}

export async function reindexDictionaryReferenceBatch(input: {
  runId?: string;
  cursor?: string;
  limit?: number;
  mode?: 'new' | 'resume' | 'stale';
  onProgress?: (progress: DictionaryReferenceReindexProgress) => Promise<void>;
  signal?: AbortSignal;
  assertNotCancelled?: () => Promise<void>;
} = {}): Promise<DictionaryReferenceReindexBatchResult> {
  const limit = normalizeLimit(input.limit, env.DICTIONARY_REFERENCE_REINDEX_BATCH_SIZE, 500);
  await assertDictionaryReferenceIndexNotCancelled(input);
  await verifyModelExists(env.OLLAMA_EMBED_MODEL);
  await assertDictionaryReferenceIndexNotCancelled(input);
  const vectorLocaleConfig = getDictionaryReferenceVectorLocaleConfig();
  const localeFilter = vectorLocaleConfig.isAllLocaleVectorIndex
    ? undefined
    : inArray(lot51StringSources.lang, vectorLocaleConfig.locales);
  const cursorFilter = input.cursor ? gt(lot51StringSources.id, input.cursor) : undefined;
  const rowsQuery = db
    .select({
      id: lot51StringSources.id,
      sourceHash: lot51StringSources.sourceHash,
      value: lot51StringSources.value,
      pack: lot51StringSources.pack,
      lang: lot51StringSources.lang,
    })
    .from(lot51StringSources);
  const rows =
    input.mode === 'stale'
      ? await rowsQuery
          .leftJoin(
            dictionaryReferenceEmbeddings,
            and(
              eq(dictionaryReferenceEmbeddings.sourceId, lot51StringSources.id),
              eq(dictionaryReferenceEmbeddings.embeddingModel, env.OLLAMA_EMBED_MODEL)
            )
          )
          .where(and(localeFilter, cursorFilter, getActiveDictionarySourceFilter(), getStaleDictionaryReferenceEmbeddingFilter()))
          .orderBy(asc(lot51StringSources.id))
          .limit(limit)
      : await rowsQuery
          .where(and(localeFilter, cursorFilter, getActiveDictionarySourceFilter()))
          .orderBy(asc(lot51StringSources.id))
          .limit(limit);

  let indexed = 0;
  let skipped = 0;
  let removed = 0;
  let failed = 0;
  let consecutiveFailures = 0;
  const failures: DictionaryReferenceReindexBatchResult['failures'] = [];

  const reportProgress = async (currentSourceId: string | null) => {
    await assertDictionaryReferenceIndexNotCancelled(input);
    await input.onProgress?.({
      stage: 'running',
      cursor: input.cursor ?? null,
      currentSourceId,
      fetched: rows.length,
      processed: indexed + skipped + removed + failed,
      indexed,
      skipped,
      removed,
      failed,
      limit,
    });
  };

  for (const row of rows) {
    await assertDictionaryReferenceIndexNotCancelled(input);
    await reportProgress(row.id);
    try {
      if (
        input.runId &&
        (await isDictionaryReferenceSourceQuarantined({
          sourceId: row.id,
          sourceHash: buildDictionaryReferenceCurrentSourceHash(row),
        }))
      ) {
        skipped += 1;
        await reportProgress(row.id);
        continue;
      }

      const result = await syncDictionaryReferenceForSource(row.id, { ...input, runId: input.runId });
      await assertDictionaryReferenceIndexNotCancelled(input);
      consecutiveFailures = 0;
      if (result.action === 'indexed') indexed += 1;
      if (result.action === 'skipped') skipped += 1;
      if (result.action === 'removed') removed += 1;
    } catch (error) {
      if (input.signal?.aborted || isJobCancellationError(error)) {
        await assertDictionaryReferenceIndexNotCancelled(input);
        throw error;
      }
      failed += 1;
      const message = getErrorMessage(error);
      const recordedFailure = input.runId
        ? await recordDictionaryReferenceIndexFailure({
            runId: input.runId,
            sourceId: row.id,
            error,
          }).catch((recordError) => {
            console.warn(
              `[DictionaryReference] Failed to persist index failure for source ${row.id}.`,
              recordError
            );
            return classifyDictionaryReferenceIndexError(error);
          })
        : classifyDictionaryReferenceIndexError(error);
      const recoverableSourceError = !recordedFailure.infrastructure;
      if (!recordedFailure.retryable) {
        await removeDictionaryReferenceBySourceId(row.id);
      }
      consecutiveFailures = recoverableSourceError ? 0 : consecutiveFailures + 1;
      if (failures.length < 25) {
        failures.push({ sourceId: row.id, message });
      }
      console.warn(
        `[DictionaryReference] Skipping source ${row.id} during reindex` +
          `${recoverableSourceError ? ` after ${recordedFailure.code}` : ''}: ${message}`
      );

      if (consecutiveFailures >= 5) {
        const stoppedReason =
          `Dictionary reference reindex paused after ${consecutiveFailures} consecutive infrastructure failures. ` +
          `Last error: ${message}`;
        await reportProgress(row.id);

        return {
          fetched: rows.length,
          indexed,
          skipped,
          removed,
          failed,
          failures,
          nextCursor: null,
          done: true,
          stoppedEarly: true,
          stoppedReason,
        };
      }
    }

    await reportProgress(row.id);
    await assertDictionaryReferenceIndexNotCancelled(input);
  }

  const nextCursor = rows.length === limit ? rows.at(-1)?.id ?? null : null;
  return {
    fetched: rows.length,
    indexed,
    skipped,
    removed,
    failed,
    failures,
    nextCursor,
    done: nextCursor === null,
  };
}

export async function getExactDictionaryReferences(input: {
  instanceId: string;
  pack?: string | null;
  limit?: number;
}): Promise<DictionaryReferenceMatch[]> {
  const limit = normalizeLimit(input.limit, 12, 50);
  const candidateLimit = Math.max(limit * 3, 50);
  const whereExpr = input.pack
    ? and(eq(lot51StringSources.instanceId, input.instanceId), eq(lot51StringSources.pack, input.pack), getActiveDictionarySourceFilter())
    : and(eq(lot51StringSources.instanceId, input.instanceId), getActiveDictionarySourceFilter());

  const rows = await db
    .select({
      sourceId: lot51StringSources.id,
      instanceId: lot51StringSources.instanceId,
      instanceIdShort: lot51StringSources.instanceIdShort,
      pack: lot51StringSources.pack,
      locale: lot51StringSources.lang,
      text: lot51StringSources.value,
    })
    .from(lot51StringSources)
    .where(whereExpr)
    .orderBy(
      input.pack ? sql`case when ${lot51StringSources.pack} = ${input.pack} then 0 else 1 end` : asc(lot51StringSources.pack),
      asc(lot51StringSources.lang)
    )
    .limit(candidateLimit);

  return rows
    .sort((left, right) => {
      if (input.pack) {
        const leftPackRank = left.pack === input.pack ? 0 : 1;
        const rightPackRank = right.pack === input.pack ? 0 : 1;
        if (leftPackRank !== rightPackRank) return leftPackRank - rightPackRank;
      } else {
        const packSort = left.pack.localeCompare(right.pack);
        if (packSort !== 0) return packSort;
      }

      const localeRankSort =
        getCrossLocaleReferenceLocaleRank(left.locale) - getCrossLocaleReferenceLocaleRank(right.locale);
      if (localeRankSort !== 0) return localeRankSort;

      return left.locale.localeCompare(right.locale) || left.sourceId.localeCompare(right.sourceId);
    })
    .slice(0, limit)
    .map((row) => ({
      ...row,
      distance: null,
      matchType: 'exact_instance',
    }));
}

type DictionaryReferenceVectorRow = Omit<DictionaryReferenceMatch, 'matchType'> & { distance: number };

function buildPgVectorLiteral(values: number[]): string {
  return `[${values.join(',')}]`;
}

function buildDictionaryReferenceFullDistanceSql(vectorString: string) {
  return sql<number>`${dictionaryReferenceEmbeddings.embedding} <=> ${vectorString}::${sql.raw(
    EMBEDDING_VECTOR_SQL_TYPE
  )}`;
}

function buildDictionaryReferenceAnnDistanceSql(vectorString: string) {
  return sql<number>`subvector(${dictionaryReferenceEmbeddings.embedding}, 1, ${sql.raw(
    String(EMBEDDING_VECTOR_ANN_DIMENSIONS)
  )})::${sql.raw(EMBEDDING_VECTOR_ANN_SQL_TYPE)} <=> ${vectorString}::${sql.raw(EMBEDDING_VECTOR_ANN_SQL_TYPE)}`;
}

function rerankDictionaryReferenceRows(rows: DictionaryReferenceVectorRow[]): DictionaryReferenceVectorRow[] {
  return rows.filter((row) => Number.isFinite(row.distance)).sort((left, right) => left.distance - right.distance);
}

function buildDictionaryReferenceSelect(vectorString: string, extraWhere?: SQL<unknown>) {
  const distance = buildDictionaryReferenceFullDistanceSql(vectorString);

  return db
    .select({
      sourceId: dictionaryReferenceEmbeddings.sourceId,
      instanceId: dictionaryReferenceEmbeddings.instanceId,
      instanceIdShort: dictionaryReferenceEmbeddings.instanceIdShort,
      pack: dictionaryReferenceEmbeddings.pack,
      locale: dictionaryReferenceEmbeddings.locale,
      text: dictionaryReferenceEmbeddings.text,
      distance,
    })
    .from(dictionaryReferenceEmbeddings)
    .where(
      and(
        eq(dictionaryReferenceEmbeddings.embeddingModel, env.OLLAMA_EMBED_MODEL),
        getCurrentEmbeddingVersionFilter(),
        sql`exists (
          select 1
          from "lot51_string_sources" lss
          where lss."id" = ${dictionaryReferenceEmbeddings.sourceId}
            and coalesce(lss."source_lifecycle", 'active') = 'active'
        )`,
        extraWhere
      )
    );
}

function buildLexicalDictionaryTerms(englishText: string): string[] {
  return compactDictionaryTextForEmbedding(englishText)
    .split(/\s+/)
    .map((term) => term.trim())
    .filter((term) => term.length >= 4)
    .filter((term, index, all) => all.indexOf(term) === index)
    .slice(0, 8);
}

function shouldUseLexicalDictionaryPreflight(englishText: string, terms: string[]): boolean {
  if (terms.length === 0) return false;
  const compactText = compactDictionaryTextForEmbedding(englishText);
  return compactText.length <= 140 || terms.length <= 4;
}

function hasEnoughLexicalDictionaryPreflightMatches(
  matches: DictionaryReferenceMatch[],
  limit: number,
  termCount: number
): boolean {
  if (termCount <= 1) return false;
  const requiredMatches = Math.min(limit, Math.max(2, Math.min(4, termCount + 1)));
  return matches.length >= requiredMatches;
}

function shouldBlendLexicalDictionaryMatches(matches: DictionaryReferenceMatch[], limit: number): boolean {
  if (matches.length < limit) return true;
  const bestDistance = matches.find((match) => match.matchType === 'vector')?.distance;
  return typeof bestDistance !== 'number' || !Number.isFinite(bestDistance) || bestDistance > 0.08;
}

function countLexicalTermCoverage(text: string, terms: string[]): number {
  const normalized = compactDictionaryTextForEmbedding(text).toLowerCase();
  return terms.reduce((total, term) => (
    normalized.includes(term.toLowerCase()) ? total + 1 : total
  ), 0);
}

function shouldKeepTopVectorBeforeLexical(match: DictionaryReferenceMatch | undefined, terms: string[]): boolean {
  if (!match || match.matchType !== 'vector') return false;
  if (typeof match.distance === 'number' && Number.isFinite(match.distance) && match.distance <= 0.08) {
    return true;
  }

  return countLexicalTermCoverage(match.text, terms) >= Math.min(3, Math.ceil(terms.length * 0.4));
}

async function getLexicalDictionaryReferenceMatches(input: {
  englishText: string;
  pack?: string | null;
  limit: number;
  excludeSourceIds?: Set<string>;
}): Promise<DictionaryReferenceMatch[]> {
  const terms = buildLexicalDictionaryTerms(input.englishText);
  if (terms.length === 0) return [];

  const textMatches = or(...terms.map((term) => ilike(lot51StringSources.value, `%${term}%`)));
  const lexicalScore = sql<number>`(${sql.join(
    terms.map((term) => sql`case when ${lot51StringSources.value} ilike ${`%${term}%`} then 1 else 0 end`),
    sql` + `
  )})`;
  const rows = await db
    .select({
      sourceId: lot51StringSources.id,
      instanceId: lot51StringSources.instanceId,
      instanceIdShort: lot51StringSources.instanceIdShort,
      pack: lot51StringSources.pack,
      locale: lot51StringSources.lang,
      text: lot51StringSources.value,
      lexicalScore,
    })
    .from(lot51StringSources)
    .where(
      and(
        eq(lot51StringSources.lang, 'English'),
        getActiveDictionarySourceFilter(),
        input.pack ? eq(lot51StringSources.pack, input.pack) : undefined,
        textMatches
      )
    )
    .orderBy(desc(lexicalScore), sql`length(${lot51StringSources.value}) asc`, asc(lot51StringSources.pack), asc(lot51StringSources.id))
    .limit(Math.max(input.limit * 8, 40));

  const seen = input.excludeSourceIds ?? new Set<string>();
  const matches: DictionaryReferenceMatch[] = [];
  const minimumLexicalScore = Math.min(2, terms.length);
  for (const row of rows) {
    if (Number(row.lexicalScore ?? 0) < minimumLexicalScore) continue;
    if (seen.has(row.sourceId)) continue;
    seen.add(row.sourceId);
    matches.push({
      sourceId: row.sourceId,
      instanceId: row.instanceId,
      instanceIdShort: row.instanceIdShort,
      pack: row.pack,
      locale: row.locale,
      text: row.text,
      distance: null,
      matchType: 'lexical',
    });
    if (matches.length >= input.limit) break;
  }

  return matches;
}

export async function getDictionaryReferenceMatches(input: {
  englishText: string;
  pack?: string | null;
  limit?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<DictionaryReferenceMatch[]> {
  try {
    const limit = normalizeLimit(input.limit, 8, 30);
    const candidateLimit = Math.min(Math.max(limit * 20, 120), 600);
    const queryInput = buildDictionaryEmbeddingInput({
      value: input.englishText,
      pack: input.pack ?? 'BASE_GAME',
      lang: 'English',
    });
    if (queryInput.lowInformation) {
      return await getLexicalDictionaryReferenceMatches({
        englishText: input.englishText,
        pack: input.pack,
        limit,
      });
    }

    const lexicalTerms = buildLexicalDictionaryTerms(input.englishText);
    let prefetchedLexicalRows: DictionaryReferenceMatch[] = [];
    if (shouldUseLexicalDictionaryPreflight(input.englishText, lexicalTerms)) {
      prefetchedLexicalRows = await getLexicalDictionaryReferenceMatches({
        englishText: input.englishText,
        pack: input.pack,
        limit: Math.min(limit, 6),
      });
      if (hasEnoughLexicalDictionaryPreflightMatches(prefetchedLexicalRows, limit, lexicalTerms.length)) {
        return prefetchedLexicalRows.slice(0, limit);
      }
    }

    const queryEmbedding = await embedDictionaryReferenceText(queryInput, {
      reuseStoredVector: true,
      timeoutMs: input.timeoutMs,
      signal: input.signal,
    });
    const vectorString = buildPgVectorLiteral(queryEmbedding.embedding);
    const annVectorString = buildPgVectorLiteral(queryEmbedding.embedding.slice(0, EMBEDDING_VECTOR_ANN_DIMENSIONS));
    const annDistance = buildDictionaryReferenceAnnDistanceSql(annVectorString);
    const seen = new Set<string>();
    const results: DictionaryReferenceMatch[] = [];

    const appendVectorRows = (rows: DictionaryReferenceVectorRow[]) => {
      for (const row of rows) {
        if (!isRelevantVectorDistance(row.distance)) continue;
        if (seen.has(row.sourceId)) continue;
        seen.add(row.sourceId);
        results.push({ ...row, matchType: 'vector' });
        if (results.length >= limit) break;
      }
    };

    if (input.pack) {
      const preferredRows = await buildDictionaryReferenceSelect(vectorString, eq(dictionaryReferenceEmbeddings.pack, input.pack))
        .orderBy(annDistance, desc(dictionaryReferenceEmbeddings.updatedAt))
        .limit(candidateLimit);
      appendVectorRows(rerankDictionaryReferenceRows(preferredRows));
    }

    if (results.length < limit) {
      const fallbackRows = await buildDictionaryReferenceSelect(vectorString)
        .orderBy(annDistance, desc(dictionaryReferenceEmbeddings.updatedAt))
        .limit(candidateLimit);
      appendVectorRows(rerankDictionaryReferenceRows(fallbackRows));
    }

    if (shouldBlendLexicalDictionaryMatches(results, limit)) {
      if (results.length >= limit && shouldKeepTopVectorBeforeLexical(results[0], lexicalTerms)) {
        return results;
      }
      const lexicalRows = prefetchedLexicalRows.length > 0
        ? prefetchedLexicalRows.filter((match) => !seen.has(match.sourceId)).slice(0, Math.min(limit, 4))
        : await getLexicalDictionaryReferenceMatches({
          englishText: input.englishText,
          pack: input.pack,
          limit: Math.min(limit, 4),
          excludeSourceIds: seen,
        });
      if (lexicalRows.length > 0) {
        const strongVectorPrefix = shouldKeepTopVectorBeforeLexical(results[0], lexicalTerms) ? results.slice(0, 1) : [];
        const lexicalSeen = new Set(strongVectorPrefix.map((match) => match.sourceId));
        const blended = [...strongVectorPrefix];

        for (const match of lexicalRows) {
          if (lexicalSeen.has(match.sourceId)) continue;
          lexicalSeen.add(match.sourceId);
          blended.push(match);
        }
        for (const match of results) {
          if (lexicalSeen.has(match.sourceId)) continue;
          lexicalSeen.add(match.sourceId);
          blended.push(match);
        }

        return blended.slice(0, limit);
      }
    }

    return results;
  } catch (error) {
    if (input.signal?.aborted || isJobCancellationError(error)) {
      throw error;
    }
    console.warn('[DictionaryReference] Failed to retrieve vector dictionary references.', error instanceof Error ? error.message : String(error));
    try {
      return await getLexicalDictionaryReferenceMatches({
        englishText: input.englishText,
        pack: input.pack,
        limit: normalizeLimit(input.limit, 8, 30),
      });
    } catch (fallbackError) {
      console.warn(
        '[DictionaryReference] Failed to retrieve lexical dictionary references.',
        fallbackError instanceof Error ? fallbackError.message : String(fallbackError)
      );
      return [];
    }
  }
}
