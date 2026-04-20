// ── Translation Status ──────────────────────────────────────
export const TRANSLATION_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'ai_generated',
  'needs_review',
] as const;

export type TranslationStatus = (typeof TRANSLATION_STATUSES)[number];

// ── Evaluation Job Status ───────────────────────────────────
export const JOB_STATUSES = [
  'queued',
  'processing',
  'completed',
  'failed',
] as const;

export type JobStatus = (typeof JOB_STATUSES)[number];

// ── AI Evaluation Result ────────────────────────────────────
/** Structured JSON output from the Ollama evaluator */
export interface EvaluationResult {
  /** The letter ID of the selected option (A, B, C...) or null if all are below threshold */
  selectedOption: string | null;
  /** Quality confidence on a 1-10 scale */
  confidenceScore: number;
  /** Brief justification for the decision */
  reason: string;
  /** Whether a generative fallback translation was triggered */
  fallbackGenerated: boolean;
}

// ── Translation Option ──────────────────────────────────────
/** A single Vietnamese translation candidate for grouping */
export interface TranslationOption {
  id: string; // Letter ID: A, B, C...
  text: string;
  translationId: number; // DB primary key
  originalRow: number | null;
}

// ── Grouped Translation ─────────────────────────────────────
/** An InstanceID with its English source and all Vietnamese candidates */
export interface TranslationGroup {
  instanceId: string;
  englishText: string;
  vietnameseOptions: TranslationOption[];
}

// ── Pagination ──────────────────────────────────────────────
export interface PaginationParams {
  page: number;
  pageSize: number;
}

export interface PaginatedResult<T> {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}
