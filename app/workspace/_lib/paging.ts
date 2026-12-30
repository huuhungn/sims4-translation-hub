import type { PageJump } from '@/lib/workspace-page-jump';

export const WORKSPACE_DEFAULT_PAGE_SIZE = 50;
export const WORKSPACE_MIN_PAGE_SIZE = 10;
export const WORKSPACE_MAX_PAGE_SIZE = 500;

export function clampWorkspacePageSize(value: number): number {
  if (!Number.isFinite(value)) return WORKSPACE_DEFAULT_PAGE_SIZE;
  return Math.min(WORKSPACE_MAX_PAGE_SIZE, Math.max(WORKSPACE_MIN_PAGE_SIZE, Math.floor(value)));
}

export function getJumpEndMessage(jump: Pick<PageJump, 'direction' | 'unapprovedOnly'>): string {
  if (!jump.unapprovedOnly) return 'Đã duyệt. Đây là dòng cuối của danh sách.';
  return jump.direction === 1 ? 'Không còn dòng chưa duyệt nào phía sau.' : 'Không còn dòng chưa duyệt nào phía trước.';
}
