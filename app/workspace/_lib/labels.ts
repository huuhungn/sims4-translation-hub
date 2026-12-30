import type { TranslationStatus } from '@/types';
import { getPackDisplayName } from '@/lib/sims-reference';
import type {
  WorkspaceAiScoreFilter,
  WorkspaceFilter,
  WorkspaceSourceFilter,
} from '@/hooks/workspace/useWorkspaceScope';
import { normalizeDisplayStatus, type WorkspaceDisplayStatus } from '@/contracts/workspace';

const statusMeta: Record<
  TranslationStatus,
  {
    label: string;
    badgeClassName: string;
  }
> = {
  pending: {
    label: 'Chờ xử lý',
    badgeClassName: 'border-slate-500/40 bg-slate-500/10 text-slate-700',
  },
  ai_translated: {
    label: 'AI gợi ý',
    badgeClassName: 'border-blue-500/30 bg-blue-500/12 text-blue-700',
  },
  human_edited: {
    label: 'Người dịch đã sửa',
    badgeClassName: 'border-amber-500/30 bg-amber-500/12 text-amber-800',
  },
  approved: {
    label: 'Đã duyệt',
    badgeClassName: 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700',
  },
  rejected: {
    label: 'Từ chối',
    badgeClassName: 'border-rose-500/30 bg-rose-500/12 text-rose-700',
  },
  needs_review: {
    label: 'Cần soát',
    badgeClassName: 'border-orange-500/30 bg-orange-500/12 text-orange-700',
  },
};

const displayStatusMeta: Record<
  WorkspaceDisplayStatus,
  {
    label: string;
    badgeClassName: string;
    panelClassName: string;
  }
> = {
  not_translated: {
    label: 'Chưa dịch',
    badgeClassName: 'border-slate-500/40 bg-slate-500/12 text-slate-700',
    panelClassName: 'border-slate-500/30 bg-slate-500/10 text-slate-700',
  },
  draft: {
    label: 'Nháp',
    badgeClassName: 'border-amber-400/40 bg-amber-500/15 text-amber-800',
    panelClassName: 'border-amber-400/35 bg-amber-500/12 text-amber-800',
  },
  ai_suggested: {
    label: 'AI gợi ý',
    badgeClassName: 'border-indigo-400/40 bg-indigo-500/15 text-indigo-700',
    panelClassName: 'border-indigo-400/35 bg-indigo-500/12 text-indigo-700',
  },
  needs_review: {
    label: 'Cần soát',
    badgeClassName: 'border-orange-400/40 bg-orange-500/15 text-orange-800',
    panelClassName: 'border-orange-400/35 bg-orange-500/12 text-orange-800',
  },
  approved: {
    label: 'Đã duyệt',
    badgeClassName: 'border-emerald-400/45 bg-emerald-500/15 text-emerald-700',
    panelClassName: 'border-emerald-400/35 bg-emerald-500/12 text-emerald-700',
  },
  rejected: {
    label: 'Từ chối',
    badgeClassName: 'border-rose-400/45 bg-rose-500/15 text-rose-700',
    panelClassName: 'border-rose-400/35 bg-rose-500/12 text-rose-700',
  },
};

export function getStatusLabel(status: WorkspaceFilter | TranslationStatus | WorkspaceDisplayStatus): string {
  if (status === 'all') return 'Mọi trạng thái';
  if (status in displayStatusMeta) return displayStatusMeta[status as WorkspaceDisplayStatus].label;
  return statusMeta[status as TranslationStatus]?.label ?? status;
}

export function getSourceFilterLabel(sourceFilter: WorkspaceSourceFilter): string {
  if (sourceFilter === 'changed') return 'Bản tiếng Anh đã đổi';
  if (sourceFilter === 'missing') return 'Mất bản tiếng Anh';
  if (sourceFilter === 'active') return 'Bản tiếng Anh hiện hành';
  if (sourceFilter === 'new') return 'Bản tiếng Anh mới nhập';
  if (sourceFilter === 'target_new') return 'Bản dịch mới tải lên';
  if (sourceFilter === 'target_changed') return 'Bản dịch đã đổi';
  if (sourceFilter === 'target_candidate_added') return 'Đã thêm phương án từ tệp tải lên';
  if (sourceFilter === 'target_unchanged') return 'Bản dịch không đổi';
  return 'Tất cả nguồn';
}

export const aiScoreFilterOptions: WorkspaceAiScoreFilter[] = [
  'all',
  'evaluated',
  'pending',
  'high_confidence',
  'low_confidence',
];

export function getAiScoreFilterLabel(filter: WorkspaceAiScoreFilter): string {
  switch (filter) {
    case 'all':
      return 'Tất cả điểm AI';
    case 'evaluated':
      return 'Đã chấm điểm (có điểm)';
    case 'pending':
      return 'Chưa chấm điểm (không có điểm)';
    case 'high_confidence':
      return 'Độ tin cậy cao (>= 85)';
    case 'low_confidence':
      return 'Độ tin cậy thấp (< 85)';
    default:
      return filter;
  }
}

export function getDisplayStatusMeta(status: unknown) {
  return displayStatusMeta[normalizeDisplayStatus(status)];
}

export function formatUpdatedAt(value: string | null | undefined): string {
  if (!value) return 'Không rõ';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Không rõ' : date.toLocaleString('vi-VN');
}

export function getErrorMessageFromPayload(payload: { error?: { message?: string } } | undefined, fallback: string): string {
  return payload?.error?.message || fallback;
}

export function formatPackLabel(value: string | null | undefined): string {
  return getPackDisplayName(value) || value || 'BASE_GAME';
}

export function formatReviewAuditItem(value: string): string {
  return value.replace(/^(tag|placeholder|token|sims_literal):/, '');
}
