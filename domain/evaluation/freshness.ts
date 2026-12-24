import type { CandidateScore } from '@/types';

export const EVALUATION_VERSION = 'sims4-eval-v3.0';

export type EvaluationFreshnessContext = {
  evaluationVersion: string;
  promptHash: string;
  modelName: string;
};

export function isCandidateScoreStale(
  candidate: CandidateScore | null | undefined,
  freshness: EvaluationFreshnessContext | null
): boolean {
  if (!candidate) return false;
  if (!candidate.evaluationVersion || candidate.evaluationVersion !== EVALUATION_VERSION) return true;
  if (!freshness) return false;
  if (!candidate.promptHash || candidate.promptHash !== freshness.promptHash) return true;
  if (!candidate.modelName || candidate.modelName !== freshness.modelName) return true;
  return false;
}

// The same rule in SQL, for queries that read one `candidate_scores` element as JSONB (`column` is raw SQL text such
// as `score`). The tag is the caller's drizzle `sql`, passed in so `domain/` stays free of `drizzle-orm`; `joiner` is
// the caller's text between conditions, so each query keeps its SQL text byte for byte. A null `promptHash` drops that
// condition (the rag-health fallback when the active prompt fails to load); unlike `isCandidateScoreStale(score, null)`,
// the model name is still compared then. tests/db/score-freshness.db.test.ts pins both.
export type ScoreFreshnessSqlInput = {
  evaluationVersion: string;
  promptHash: string | null;
  modelName: string;
};

type SqlTag<T> = (strings: TemplateStringsArray, ...values: unknown[]) => T;

function scoreFreshnessSql<T>(
  sql: SqlTag<T>,
  column: string,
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
  strings.push('');
  return sql(Object.assign(strings, { raw: strings }), ...conditions.map(([, value]) => value));
}

// Matches the scores `isCandidateScoreStale` keeps: every field equal to the current one. The hash is required here:
// the approval script selects rows with this, and dropping the condition would select scores of an old prompt.
export function freshScoreSql<T>(
  sql: SqlTag<T>,
  column: string,
  input: ScoreFreshnessSqlInput & { promptHash: string },
  joiner: string
): T {
  return scoreFreshnessSql(sql, column, input, '=', joiner);
}

// Matches the scores `isCandidateScoreStale` flags: any field missing or different.
export function staleScoreSql<T>(sql: SqlTag<T>, column: string, input: ScoreFreshnessSqlInput, joiner: string): T {
  return scoreFreshnessSql(sql, column, input, '<>', joiner);
}
