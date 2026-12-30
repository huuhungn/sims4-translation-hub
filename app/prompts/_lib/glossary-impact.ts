import type {
  GlossaryImpactEvaluationEvidence,
  GlossaryImpactFilter,
  GlossaryImpactRecommendedAction,
  GlossaryImpactSampleRow,
} from './types';

export const GLOSSARY_IMPACT_FILTERS: Array<{ value: GlossaryImpactFilter; label: string }> = [
  { value: 'all', label: 'Tất cả mẫu' },
  { value: 'approved_issues', label: 'Đã duyệt có vấn đề' },
  { value: 'needs_canonical', label: 'Cần thuật ngữ chuẩn' },
  { value: 'not_scored', label: 'Chưa chấm điểm' },
  { value: 'operational_timeout', label: 'Quá thời gian vận hành' },
];
const GLOSSARY_IMPACT_QUEUE_STORAGE_PREFIX = 'sims4.glossaryImpactReview.nextIndex';
const GLOSSARY_IMPACT_BATCH_STORAGE_PREFIX = 'sims4.glossaryImpactReview.batchIndex';
const GLOSSARY_IMPACT_TRANSLATE_STORAGE_PREFIX = 'sims4.glossaryImpactReview.translateIndex';
export const GLOSSARY_IMPACT_BATCH_SIZE = 10;

export function getGlossaryImpactQueueStorageKey(filter: GlossaryImpactFilter): string {
  return `${GLOSSARY_IMPACT_QUEUE_STORAGE_PREFIX}:${filter}`;
}

export function getGlossaryImpactBatchStorageKey(filter: GlossaryImpactFilter): string {
  return `${GLOSSARY_IMPACT_BATCH_STORAGE_PREFIX}:${filter}`;
}

export function getGlossaryImpactTranslateStorageKey(filter: GlossaryImpactFilter): string {
  return `${GLOSSARY_IMPACT_TRANSLATE_STORAGE_PREFIX}:${filter}`;
}

export function collectGlossaryImpactBatchRows<T extends { id: number }>(
  rows: T[],
  startIndex: number,
  maxRows: number
): T[] {
  if (rows.length === 0 || maxRows <= 0) return [];
  const normalizedStart = ((Math.floor(startIndex) % rows.length) + rows.length) % rows.length;
  const selected: T[] = [];
  const seenIds = new Set<number>();

  for (let offset = 0; offset < rows.length && selected.length < maxRows; offset += 1) {
    const row = rows[(normalizedStart + offset) % rows.length];
    if (!row || seenIds.has(row.id)) continue;
    seenIds.add(row.id);
    selected.push(row);
  }

  return selected;
}

export function isGlossaryImpactTranslateCandidate(row: GlossaryImpactSampleRow): boolean {
  const action = row.evaluationEvidence?.recommendedNextAction;
  return action === 'generate_ai_translate';
}

export function getGlossaryImpactFilterLabel(filter: GlossaryImpactFilter): string {
  return GLOSSARY_IMPACT_FILTERS.find((item) => item.value === filter)?.label ?? 'Ảnh hưởng thuật ngữ';
}

export function formatGlossaryEvidenceScore(evidence: GlossaryImpactEvaluationEvidence): string {
  if (evidence.scoreState === 'missing') return 'chưa chấm điểm';
  if (evidence.scoreState === 'not_scored') return 'cần thử lại';
  return typeof evidence.scorePercent === 'number' ? `${Math.round(evidence.scorePercent)}/100` : 'đã chấm điểm';
}

export function glossaryEvidenceToneClass(evidence: GlossaryImpactEvaluationEvidence): string {
  if (evidence.scoreState !== 'scored') return 'border-amber-200 bg-amber-50 text-amber-800';
  if (evidence.hardBlockers.length > 0) return 'border-rose-200 bg-rose-50 text-rose-700';
  if (evidence.glossaryLockedMissing.length > 0 || evidence.groundingWarnings.length > 0) {
    return 'border-amber-200 bg-amber-50 text-amber-800';
  }
  if ((evidence.scorePercent ?? 0) >= 90) return 'border-emerald-200 bg-emerald-50 text-emerald-700';
  return 'border-cyan-200 bg-cyan-50 text-cyan-800';
}

export function formatGlossaryImpactAction(action: GlossaryImpactRecommendedAction): string {
  switch (action) {
    case 'keep':
      return 'giữ nguyên';
    case 'edit_candidate':
      return 'sửa phương án';
    case 'generate_ai_translate':
      return 'dịch bằng AI';
    case 'deep_evaluate_again':
      return 'chấm điểm sâu lại';
    case 'manual_review':
      return 'soát thủ công';
  }
}
