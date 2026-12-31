import type { WorkspaceSuggestion } from '@/contracts/workspace-options';
import type { MqmError } from '@/types';

export function getSuggestionScorePercent(
  suggestion: Pick<WorkspaceSuggestion, 'score' | 'scorePercent' | 'absoluteScore' | 'scoreStatus' | 'isNotScored' | 'llmFallbackReason' | 'qualityFallbackReason'>
): number | null {
  if (isSuggestionNotScored(suggestion)) return null;
  if (typeof suggestion.absoluteScore === 'number' && Number.isFinite(suggestion.absoluteScore)) {
    return Math.max(0, Math.min(100, suggestion.absoluteScore));
  }
  if (typeof suggestion.scorePercent === 'number' && Number.isFinite(suggestion.scorePercent)) {
    return Math.max(0, Math.min(100, suggestion.scorePercent));
  }
  if (typeof suggestion.score === 'number' && Number.isFinite(suggestion.score)) {
    return Math.max(0, Math.min(100, suggestion.score <= 10 ? suggestion.score * 10 : suggestion.score));
  }
  return null;
}

export function isSuggestionNotScored(
  suggestion: Pick<WorkspaceSuggestion, 'score' | 'scorePercent' | 'absoluteScore' | 'scoreStatus' | 'isNotScored' | 'llmFallbackReason' | 'qualityFallbackReason'>
): boolean {
  if (suggestion.isNotScored || suggestion.scoreStatus === 'not_scored') return true;
  const rawScore =
    typeof suggestion.absoluteScore === 'number'
      ? suggestion.absoluteScore
      : typeof suggestion.scorePercent === 'number'
        ? suggestion.scorePercent
        : typeof suggestion.score === 'number'
          ? suggestion.score <= 10 ? suggestion.score * 10 : suggestion.score
          : null;
  return Boolean(suggestion.llmFallbackReason || suggestion.qualityFallbackReason) && rawScore !== null && rawScore <= 1;
}

export function getSuggestionNotScoredReason(suggestion: WorkspaceSuggestion): string | null {
  if (!isSuggestionNotScored(suggestion)) return null;
  return suggestion.notScoredReason ?? suggestion.qualityFallbackReason ?? suggestion.llmFallbackReason ?? 'Bộ chấm điểm không trả về điểm dùng được.';
}

export function getSuggestionScoreBadgeClass(scorePercent: number | null): string {
  if (scorePercent === null) return 'border-border bg-card text-muted-foreground';
  if (scorePercent >= 90) return 'border-emerald-400/35 bg-emerald-500/12 text-emerald-700';
  if (scorePercent >= 70) return 'border-amber-400/35 bg-amber-500/12 text-amber-800';
  return 'border-rose-400/35 bg-rose-500/12 text-rose-700';
}

export function getSuggestionRiskLabel(flag: NonNullable<WorkspaceSuggestion['riskFlags']>[number]): string {
  switch (flag) {
    case 'source_copy':
      return 'Bị loại: chép nguyên bản tiếng Anh';
    case 'english_dominant':
      return 'Phần lớn là tiếng Anh';
    case 'mixed_language':
      return 'Lẫn ngôn ngữ';
    case 'literal_mistranslation':
      return 'Dịch sai do bám sát chữ';
    case 'format_mismatch':
      return 'Sai định dạng';
    case 'grounding_hallucination':
      return 'Không khớp nguồn tham chiếu';
    case 'mqm_critical':
      return 'Lỗi nghiêm trọng hoặc không rõ';
    case 'empty_translation':
      return 'Trống';
    case 'close_tie':
      return 'Cần soát: điểm sát nhau';
    default:
      return 'Cần soát';
  }
}

const MQM_CATEGORY_LABELS: Record<MqmError['category'], string> = {
  accuracy: 'sai nghĩa',
  fluency: 'diễn đạt',
  terminology: 'thuật ngữ',
  style: 'văn phong',
  locale: 'quy ước tiếng Việt',
  other: 'loại khác',
};
const MQM_SEVERITY_LABELS: Record<MqmError['severity'], string> = {
  minor: 'Nhẹ',
  major: 'Nặng',
  critical: 'Nghiêm trọng',
  unknown: 'Không đọc được mức lỗi',
};

export function formatMqmError({ category, severity, span }: MqmError): string {
  return `${MQM_SEVERITY_LABELS[severity]}, ${MQM_CATEGORY_LABELS[category]}${span ? `: "${span}"` : ''}`;
}

export function getSuggestionRiskBadgeClass(flag: NonNullable<WorkspaceSuggestion['riskFlags']>[number]): string {
  if (flag === 'close_tie') return 'border-amber-300/45 bg-amber-400/15 text-amber-800';
  return 'border-rose-400/35 bg-rose-500/12 text-rose-700';
}

export function hasBlockingEvaluationRisk(suggestion: WorkspaceSuggestion): boolean {
  return (suggestion.riskFlags ?? []).some((flag) => flag !== 'close_tie');
}

export function isSafeRecommendedWorkspaceOption(suggestion: WorkspaceSuggestion): boolean {
  if (suggestion.status === 'processing' || suggestion.status === 'failed') return false;
  if (isSuggestionNotScored(suggestion)) return false;
  if (suggestion.isScoreStale) return false;
  if (hasBlockingEvaluationRisk(suggestion)) return false;
  return suggestion.autoApproveEligible === true || suggestion.isRecommended === true;
}

export function getSuggestionScoreTitle(suggestion: WorkspaceSuggestion): string {
  if (isSuggestionNotScored(suggestion)) {
    return `Chưa chấm điểm: ${getSuggestionNotScoredReason(suggestion) ?? 'hãy chấm điểm lại trước khi soát.'}`;
  }
  const rubric = suggestion.rubric;
  const parts = [
    suggestion.scoreReasoning,
    rubric
      ? `Tiêu chí: nghĩa ${rubric.meaningAccuracy}, độ tự nhiên ${rubric.vietnameseNaturalness}, thuật ngữ ${rubric.terminologyConsistency}, giọng điệu ${rubric.simsTone}, định dạng ${rubric.formatIntegrity}, ngữ cảnh ${rubric.contextFit}.`
      : null,
    suggestion.autoApproveBlockedReason ? `Chặn tự động duyệt: ${suggestion.autoApproveBlockedReason}` : null,
  ].filter(Boolean);
  return parts.join('\n') || 'Điểm chấm AI';
}

export function formatScoreTraceMs(value: number | null | undefined): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  if (value < 1000) return `${Math.round(value)}ms`;
  return `${(value / 1000).toFixed(1)}s`;
}

export function formatTraceToken(value: string): string {
  return value.replace(/_/g, ' ');
}

export function getSuggestionHardBlockers(suggestion: WorkspaceSuggestion): string[] {
  const blockers = new Set<string>();
  if (suggestion.autoApproveBlockedReason) {
    blockers.add(suggestion.autoApproveBlockedReason);
  }
  for (const flag of suggestion.riskFlags ?? []) {
    if (flag === 'close_tie') continue;
    blockers.add(getSuggestionRiskLabel(flag));
  }
  if (suggestion.formatStatus === 'mismatch') {
    blockers.add('Sai cú pháp được bảo vệ');
  }
  if (suggestion.languageStatus === 'source_copy') {
    blockers.add('Chép nguyên bản tiếng Anh');
  }
  for (const warning of suggestion.groundingWarnings ?? []) {
    blockers.add(`Nguồn tham chiếu: ${warning}`);
  }
  return Array.from(blockers);
}

function isOperationalEvidenceWarning(warning: string): boolean {
  return (
    warning === 'llm_rerank_fallback' ||
    warning.startsWith('source_timeout:') ||
    warning.startsWith('source_failed:')
  );
}

export function splitSuggestionEvidenceWarnings(suggestion: WorkspaceSuggestion): {
  qualityWarnings: string[];
  operationalWarnings: string[];
} {
  const explicitQualityWarnings = suggestion.qualityWarnings ?? [];
  const explicitOperationalWarnings = suggestion.operationalWarnings ?? [];
  if (explicitQualityWarnings.length > 0 || explicitOperationalWarnings.length > 0) {
    return {
      qualityWarnings: explicitQualityWarnings,
      operationalWarnings: explicitOperationalWarnings,
    };
  }

  const warnings = suggestion.evidenceWarnings ?? [];
  return {
    qualityWarnings: warnings.filter((warning) => !isOperationalEvidenceWarning(warning)),
    operationalWarnings: warnings.filter(isOperationalEvidenceWarning),
  };
}

const DEEP_EVALUATE_FIX_FIRST_RISKS = new Set([
  'source_copy',
  'english_dominant',
  'mixed_language',
  'format_mismatch',
  'empty_translation',
  'literal_mistranslation',
]);

function shouldFixCandidateBeforeDeepEvaluate(suggestion: WorkspaceSuggestion): boolean {
  if (suggestion.formatStatus === 'mismatch') return true;
  if (suggestion.languageStatus === 'source_copy' || suggestion.languageStatus === 'english') return true;
  return (suggestion.riskFlags ?? []).some((flag) => DEEP_EVALUATE_FIX_FIRST_RISKS.has(flag));
}

function hasOperationalTimeoutEvidence(suggestion: WorkspaceSuggestion, splitWarnings: { operationalWarnings: string[] }): boolean {
  const warnings = [
    ...splitWarnings.operationalWarnings,
    ...(suggestion.evidenceWarnings ?? []),
    ...(suggestion.operationalWarnings ?? []),
  ];
  return Boolean(suggestion.llmFallbackReason || suggestion.qualityFallbackReason) ||
    warnings.some((warning) =>
      warning.startsWith('source_timeout:') ||
      warning.startsWith('source_failed:')
    );
}

function hasOperationalWarningEvidence(suggestion: WorkspaceSuggestion, splitWarnings: { operationalWarnings: string[] }): boolean {
  const warnings = [
    ...splitWarnings.operationalWarnings,
    ...(suggestion.evidenceWarnings ?? []),
    ...(suggestion.operationalWarnings ?? []),
  ];
  return hasOperationalTimeoutEvidence(suggestion, splitWarnings) ||
    warnings.some((warning) => warning === 'llm_rerank_fallback' || warning.startsWith('source_circuit_open:'));
}

export function shouldOfferDeepEvaluate(
  suggestion: WorkspaceSuggestion,
  splitWarnings: { operationalWarnings: string[] }
): boolean {
  if (shouldFixCandidateBeforeDeepEvaluate(suggestion)) return false;
  return (
    isSuggestionNotScored(suggestion) ||
    hasOperationalWarningEvidence(suggestion, splitWarnings) ||
    (suggestion.groundingWarnings ?? []).length > 0 ||
    (suggestion.riskFlags ?? []).includes('grounding_hallucination') ||
    /manual review|degraded|context|rag/i.test(suggestion.autoApproveBlockedReason ?? '')
  );
}

export function getSuggestionReviewStateLabel(
  suggestion: WorkspaceSuggestion,
  splitWarnings: { operationalWarnings: string[] }
): string | null {
  if (isSuggestionNotScored(suggestion)) return 'Chưa chấm điểm';
  if (shouldFixCandidateBeforeDeepEvaluate(suggestion)) return 'Sửa phương án trước';
  if (hasOperationalTimeoutEvidence(suggestion, splitWarnings)) return 'Quá thời gian vận hành';
  if (hasOperationalWarningEvidence(suggestion, splitWarnings)) return 'Cảnh báo vận hành';
  if (shouldOfferDeepEvaluate(suggestion, splitWarnings)) return 'Có thể chấm điểm sâu';
  if (hasBlockingEvaluationRisk(suggestion)) return 'Lỗi chặn';
  return null;
}

export function getSuggestionReviewStateBadgeClass(label: string): string {
  if (label === 'Có thể chấm điểm sâu') return 'border-blue-400/35 bg-blue-500/12 text-blue-700';
  if (label === 'Quá thời gian vận hành' || label === 'Cảnh báo vận hành' || label === 'Chưa chấm điểm') return 'border-amber-400/35 bg-amber-500/12 text-amber-800';
  return 'border-rose-400/35 bg-rose-500/12 text-rose-700';
}

export function formatEvidenceWarning(warning: string): string {
  if (warning === 'no_approved_memory_evidence') {
    return 'Cần soát thủ công: không có bằng chứng từ bộ nhớ đã duyệt.';
  }
  if (warning === 'reference_only_context') {
    return 'Cần soát thủ công: ngữ cảnh RAG đã chọn chỉ để tham khảo.';
  }
  if (warning === 'llm_rerank_fallback') {
    return 'Rerank dự phòng: bằng chứng đã chọn được dùng mà không qua LLM rerank.';
  }
  if (warning.startsWith('source_timeout:')) {
    const source = warning.split(':')[1]?.replaceAll('_', ' ') || 'nguồn RAG';
    return `Ngữ cảnh tùy chọn bị quá thời gian: ${source}.`;
  }
  if (warning.startsWith('source_failed:')) {
    const source = warning.split(':')[1]?.replaceAll('_', ' ') || 'nguồn RAG';
    return `Không lấy được ngữ cảnh tùy chọn: ${source}.`;
  }
  return warning;
}

export function getContextCompletenessLabel(value: WorkspaceSuggestion['contextCompleteness']): string | null {
  switch (value) {
    case 'complete':
      return 'Ngữ cảnh đầy đủ';
    case 'degraded_safe':
      return 'Ngữ cảnh thiếu nhưng an toàn';
    case 'degraded_review_required':
      return 'Ngữ cảnh thiếu: cần soát';
    default:
      return null;
  }
}
