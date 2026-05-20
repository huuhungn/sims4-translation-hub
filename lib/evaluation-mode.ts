export const EVALUATION_MODES = ['quality', 'balanced', 'latency', 'deep'] as const;

export type EvaluationMode = (typeof EVALUATION_MODES)[number];

export function normalizeEvaluationMode(
  value: unknown,
  fallback: EvaluationMode = 'quality'
): EvaluationMode {
  return EVALUATION_MODES.includes(value as EvaluationMode)
    ? value as EvaluationMode
    : fallback;
}
