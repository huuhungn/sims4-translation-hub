import { createHash } from 'node:crypto';
import type { CandidateScore } from '@/types';

export const EVALUATION_VERSION = 'sims4-eval-v3.0';

export type EvaluationFreshnessContext = {
  evaluationVersion: string;
  promptHash: string;
  modelName: string;
};

// The `sourceHash` of a score: sha256 hex of the row's `english_text` as stored. scoreFreshnessSql has it in SQL.
export function hashSourceText(englishText: string): string {
  return createHash('sha256').update(englishText).digest('hex');
}

// `englishText` is the row's stored `english_text`. A score without `sourceHash` is older than the field: its source is
// unknown, so it is not stale for that reason.
export function isCandidateScoreStale(
  candidate: CandidateScore | null | undefined,
  freshness: EvaluationFreshnessContext | null,
  englishText: string
): boolean {
  if (!candidate) return false;
  if (!candidate.evaluationVersion || candidate.evaluationVersion !== EVALUATION_VERSION) return true;
  if (candidate.sourceHash != null && candidate.sourceHash !== hashSourceText(englishText)) return true;
  if (!freshness) return false;
  if (!candidate.promptHash || candidate.promptHash !== freshness.promptHash) return true;
  if (!candidate.modelName || candidate.modelName !== freshness.modelName) return true;
  return false;
}

// The same rule in SQL, for queries that read one `candidate_scores` element as JSONB (`column` is raw SQL text such
// as `score`, `englishText` the row's `english_text` column in the same query). The tag is the caller's drizzle `sql`,
// passed in so `domain/` stays free of `drizzle-orm`; `joiner` is the caller's text between conditions, so each query
// keeps its SQL text byte for byte. A null `promptHash` drops that condition (the rag-health fallback when the active
// prompt fails to load); unlike `isCandidateScoreStale(score, null, text)`, the model name is still compared then.
// tests/db/score-freshness.db.test.ts pins both.
export type ScoreFreshnessSqlInput = {
  evaluationVersion: string;
  promptHash: string | null;
  modelName: string;
};

type SqlTag<T> = (strings: TemplateStringsArray, ...values: unknown[]) => T;

function scoreFreshnessSql<T>(
  sql: SqlTag<T>,
  column: string,
  englishText: string,
  input: ScoreFreshnessSqlInput,
  operator: '=' | '<>',
  joiner: string
): T {
  const fields: Array<[string, string | null]> = [
    ['evaluationVersion', input.evaluationVersion],
    ['promptHash', input.promptHash],
    ['modelName', input.modelName],
  ];
  const conditions = fields.filter(([, value]) => value !== null);
  const strings = conditions.map(
    ([field], index) => `${index === 0 ? '' : joiner}coalesce(${column} ->> '${field}', '') ${operator} `
  );
  // Never null, so `not (...)` works too; the null check comes first, so scores without a hash cost no sha256.
  const hash = `${column} ->> 'sourceHash'`;
  const nullCheck = operator === '=' ? `${hash} is null or` : `${hash} is not null and`;
  strings.push(`${joiner}(${nullCheck} ${hash} ${operator} encode(sha256(convert_to(${englishText}, 'UTF8')), 'hex'))`);
  return sql(Object.assign(strings, { raw: strings }), ...conditions.map(([, value]) => value));
}

// Matches the scores `isCandidateScoreStale` keeps: every field equal to the current one, the source hash equal or
// missing. The prompt hash is required here: the approval script selects rows with this, and dropping the condition
// would select scores of an old prompt.
export function freshScoreSql<T>(
  sql: SqlTag<T>,
  column: string,
  englishText: string,
  input: ScoreFreshnessSqlInput & { promptHash: string },
  joiner: string
): T {
  return scoreFreshnessSql(sql, column, englishText, input, '=', joiner);
}

// Matches the scores `isCandidateScoreStale` flags: any field missing or different, or a different source hash.
export function staleScoreSql<T>(
  sql: SqlTag<T>,
  column: string,
  englishText: string,
  input: ScoreFreshnessSqlInput,
  joiner: string
): T {
  return scoreFreshnessSql(sql, column, englishText, input, '<>', joiner);
}
