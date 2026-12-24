import type { CandidateScore, SourceScopeKind, TranslationStatus } from '@/types';

/** A stored row as the evaluation and generation services read it. */
export interface TranslationForEvaluation {
  id: number;
  instanceId: string;
  projectId: string | null;
  fileId: string | null;
  sourceScopeKind?: SourceScopeKind;
  sourceScopeKey?: string | null;
  sourceLabel?: string | null;
  dlcTag?: string | null;
  categoryTag?: string | null;
  englishText: string;
  vietnameseText: string;
  aiSuggestion: string | null;
  status: TranslationStatus;
  candidates: string[];
  candidateScores: CandidateScore[] | null;
}

/** The looser row that the context pack and RAG retrieval accept: every caller fills what it has. */
export interface AiContextTranslationInput {
  id?: number;
  instanceId: string;
  projectId?: string | null;
  fileId?: string | null;
  sourceScopeKind?: SourceScopeKind | null;
  sourceScopeKey?: string | null;
  sourceLabel?: string | null;
  dlcTag?: string | null;
  categoryTag?: string | null;
  englishText: string;
  vietnameseText?: string | null;
  aiSuggestion?: string | null;
  candidates?: string[] | null;
}
