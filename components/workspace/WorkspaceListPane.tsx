import type { Dispatch, ReactNode, RefObject, SetStateAction } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  FileText,
  Loader2,
  Play,
  RefreshCcw,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso';
import {
  WORKSPACE_LIST_INCREASE_VIEWPORT_BY,
  WORKSPACE_LIST_OVERSCAN,
  actionButtonVariants,
  compactActionButtonBase,
  quickFilterOptions,
  sourceFilterOptions,
} from '@/app/workspace/_lib/constants';
import { getSourceFilterLabel, getStatusLabel } from '@/app/workspace/_lib/labels';
import { WORKSPACE_MAX_PAGE_SIZE, WORKSPACE_MIN_PAGE_SIZE } from '@/app/workspace/_lib/paging';
import { ApprovedAuditFindings } from '@/components/workspace/ApprovedAuditFindings';
import { ApprovedConsistencyPanel } from '@/components/workspace/ApprovedConsistencyPanel';
import type { ApprovedQualityAuditResponse, WorkspaceDetail, WorkspaceListItem } from '@/contracts/workspace';
import type { WorkspaceFilter, WorkspaceSourceFilter } from '@/hooks/workspace/useWorkspaceScope';
import { formatNumber } from '@/lib/format-number';
import { cn } from '@/lib/utils';

type WorkspaceListPaneProps = {
  allVisibleSelected: boolean;
  toggleSelectAllVisible: () => void;
  statusFilter: WorkspaceFilter;
  setAllWorkspaceSelected: Dispatch<SetStateAction<boolean>>;
  setSelectedIds: Dispatch<SetStateAction<string[]>>;
  setStatusFilter: (nextStatus: WorkspaceFilter) => void;
  sourceFilter: WorkspaceSourceFilter;
  setSourceFilter: (nextSource: WorkspaceSourceFilter) => void;
  searchQuery: string;
  setSearchQuery: Dispatch<SetStateAction<string>>;
  approvedAudit: ApprovedQualityAuditResponse['data'] | null;
  approvedWarningProgressText: string;
  approvedQualityActionsOpen: boolean;
  setApprovedQualityActionsOpen: Dispatch<SetStateAction<boolean>>;
  approvedAuditError: string | null;
  loadApprovedQualityAudit: () => Promise<void>;
  approvedAuditLoading: boolean;
  handleEvaluateApprovedWarnings: () => Promise<void>;
  approvedAuditEvaluating: boolean;
  approvedAuditReason: string | null;
  setApprovedAuditReason: Dispatch<SetStateAction<string | null>>;
  detail: WorkspaceDetail | null;
  handleOpenAuditRow: (translationId: number) => void;
  refreshWorkspaceData: (options?: { list?: boolean; detail?: boolean; suggestions?: boolean }) => void;
  canSelectAcrossWorkspace: boolean;
  selectableVisibleItemIds: string[];
  selectAllAcrossWorkspace: () => void;
  totalItems: number;
  countsExact: boolean;
  countsPending: boolean;
  countsUnavailable: boolean;
  allWorkspaceSelected: boolean;
  workspaceListRef: RefObject<HTMLDivElement | null>;
  initialListLoading: boolean;
  visibleItems: WorkspaceListItem[];
  virtuosoRef: RefObject<VirtuosoHandle | null>;
  computeWorkspaceItemKey: (index: number, item: WorkspaceListItem) => string;
  renderWorkspaceListItem: (index: number, item: WorkspaceListItem) => ReactNode;
  showBulkBar: boolean;
  selectedCount: number;
  clearSelection: () => void;
  handleBulkApproveBest: () => Promise<void>;
  bulkApprovingBest: boolean;
  selectedApprovableIds: number[];
  handleBulkApprove: () => Promise<void>;
  bulkApproving: boolean;
  selectedUnapprovableIds: number[];
  handleBulkUnapprove: () => Promise<void>;
  bulkUnapproving: boolean;
  handleRunAiEvaluation: () => Promise<void>;
  bulkEvaluating: boolean;
  selectedEvaluableIds: number[];
  handleRunAiEvaluationAndApprove: () => Promise<void>;
  bulkEvaluateApproving: boolean;
  selectedReevaluationApprovalIds: number[];
  handleBatchAiTranslate: () => Promise<void>;
  bulkBatchTranslating: boolean;
  selectedBatchTranslatableIds: number[];
  handleBulkDelete: () => Promise<void>;
  bulkDeleting: boolean;
  visibleStart: number;
  visibleEnd: number;
  pageSizeValue: string;
  setPageSizeValue: Dispatch<SetStateAction<string>>;
  applyPageSizeValue: () => void;
  goToWorkspacePage: (nextPage: number) => void;
  workspacePage: number;
  workspaceTotalPages: number;
  workspaceRefreshing: boolean;
  pageJumpValue: string;
  setPageJumpValue: Dispatch<SetStateAction<string>>;
  applyPageJumpValue: () => void;
};

export function WorkspaceListPane({
  allVisibleSelected,
  toggleSelectAllVisible,
  statusFilter,
  setAllWorkspaceSelected,
  setSelectedIds,
  setStatusFilter,
  sourceFilter,
  setSourceFilter,
  searchQuery,
  setSearchQuery,
  approvedAudit,
  approvedWarningProgressText,
  approvedQualityActionsOpen,
  setApprovedQualityActionsOpen,
  approvedAuditError,
  loadApprovedQualityAudit,
  approvedAuditLoading,
  handleEvaluateApprovedWarnings,
  approvedAuditEvaluating,
  approvedAuditReason,
  setApprovedAuditReason,
  detail,
  handleOpenAuditRow,
  refreshWorkspaceData,
  canSelectAcrossWorkspace,
  selectableVisibleItemIds,
  selectAllAcrossWorkspace,
  totalItems,
  countsExact,
  countsPending,
  countsUnavailable,
  allWorkspaceSelected,
  workspaceListRef,
  initialListLoading,
  visibleItems,
  virtuosoRef,
  computeWorkspaceItemKey,
  renderWorkspaceListItem,
  showBulkBar,
  selectedCount,
  clearSelection,
  handleBulkApproveBest,
  bulkApprovingBest,
  selectedApprovableIds,
  handleBulkApprove,
  bulkApproving,
  selectedUnapprovableIds,
  handleBulkUnapprove,
  bulkUnapproving,
  handleRunAiEvaluation,
  bulkEvaluating,
  selectedEvaluableIds,
  handleRunAiEvaluationAndApprove,
  bulkEvaluateApproving,
  selectedReevaluationApprovalIds,
  handleBatchAiTranslate,
  bulkBatchTranslating,
  selectedBatchTranslatableIds,
  handleBulkDelete,
  bulkDeleting,
  visibleStart,
  visibleEnd,
  pageSizeValue,
  setPageSizeValue,
  applyPageSizeValue,
  goToWorkspacePage,
  workspacePage,
  workspaceTotalPages,
  workspaceRefreshing,
  pageJumpValue,
  setPageJumpValue,
  applyPageJumpValue,
}: WorkspaceListPaneProps) {
  return (
    <section className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl shadow-black/20 xl:w-[420px] xl:min-w-[420px]">
      <div className="border-b border-border px-3 py-2">
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <label className="flex h-9 shrink-0 items-center gap-2 text-xs font-semibold text-muted-foreground">
              <input
                type="checkbox"
                checked={allVisibleSelected}
                onChange={toggleSelectAllVisible}
                className="h-4 w-4 rounded border-border bg-card text-blue-700 focus:ring-blue-400"
              />
              Chọn trang
            </label>
            <label className="min-w-0 flex-1">
              <span className="sr-only">Trạng thái</span>
              <select
                value={statusFilter}
                onChange={(event) => {
                  setAllWorkspaceSelected(false);
                  setSelectedIds([]);
                  setStatusFilter(event.target.value as WorkspaceFilter);
                }}
                className="h-9 w-full rounded-lg border border-border bg-background px-2 text-xs font-bold text-foreground outline-none transition focus:border-blue-400"
              >
                {quickFilterOptions.map((status) => (
                  <option key={status} value={status}>
                    {getStatusLabel(status)}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0 flex-1">
              <span className="sr-only">Nguồn</span>
              <select
                value={sourceFilter}
                onChange={(event) => {
                  setAllWorkspaceSelected(false);
                  setSelectedIds([]);
                  setSourceFilter(event.target.value as WorkspaceSourceFilter);
                }}
                className="h-9 w-full rounded-lg border border-border bg-background px-2 text-xs font-bold text-foreground outline-none transition focus:border-blue-400"
              >
                {sourceFilterOptions.map((sourceOption) => (
                  <option key={sourceOption} value={sourceOption}>
                    {getSourceFilterLabel(sourceOption)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => {
                setAllWorkspaceSelected(false);
                setSelectedIds([]);
                setSearchQuery(event.target.value);
              }}
              placeholder="Tìm theo key, bản tiếng Anh, bản tiếng Việt hoặc phương án AI trong các pack đã chọn…"
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-blue-500/50 focus:outline-none"
            />
          </div>
          {statusFilter === 'approved' ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50/80 px-2.5 py-2 text-[11px] font-semibold text-amber-950 shadow-sm">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded-full border border-amber-300 bg-white px-2 py-0.5 font-black">
                  Kiểm tra dòng đã duyệt: {approvedAudit ? `${approvedAudit.auditedCount} đã kiểm tra` : 'chưa quét'}
                </span>
                <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 font-black text-emerald-800">
                  {approvedAudit ? `${approvedAudit.severeCount} nghiêm trọng` : '0 nghiêm trọng'}
                </span>
                <span className="rounded-full border border-amber-300 bg-white px-2 py-0.5 font-black">
                  {approvedAudit ? `${approvedAudit.warningCount} cảnh báo` : 'chưa rõ số cảnh báo'}
                </span>
                <span className="rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 font-black text-blue-800">
                  {approvedWarningProgressText}
                </span>
                <button
                  type="button"
                  onClick={() => setApprovedQualityActionsOpen((current) => !current)}
                  className="ml-auto inline-flex items-center rounded-md border border-amber-300 bg-white px-2 py-0.5 font-black uppercase tracking-[0.1em] text-amber-900 transition hover:bg-amber-100"
                  aria-expanded={approvedQualityActionsOpen}
                >
                  Thao tác chất lượng
                </button>
              </div>
              {approvedAuditError ? (
                <div className="mt-2 rounded-md border border-rose-200 bg-rose-50 px-2 py-1 font-semibold text-rose-700">
                  {approvedAuditError}
                </div>
              ) : null}
              {approvedQualityActionsOpen ? (
                <div className="mt-2 rounded-lg border border-amber-200 bg-white/80 p-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void loadApprovedQualityAudit()}
                      disabled={approvedAuditLoading}
                      className="inline-flex items-center gap-1 rounded-md border border-amber-500 bg-white px-2.5 py-1 font-bold text-amber-900 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {approvedAuditLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCcw className="h-3.5 w-3.5" />}
                      Quét
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleEvaluateApprovedWarnings()}
                      disabled={!approvedAudit || approvedAudit.warningCount === 0 || approvedAuditEvaluating}
                      className="inline-flex items-center gap-1 rounded-md border border-amber-600 bg-amber-600 px-2.5 py-1 font-bold text-white transition hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {approvedAuditEvaluating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                      Chấm điểm dòng có cảnh báo
                    </button>
                  </div>
                  {approvedAudit ? (
                    <ApprovedAuditFindings
                      topReasons={approvedAudit.topReasons}
                      findings={approvedAudit.findings}
                      openReason={approvedAuditReason}
                      onOpenReason={setApprovedAuditReason}
                      openRowId={detail?.translationId ?? null}
                      onOpenRow={handleOpenAuditRow}
                    />
                  ) : (
                    <div className="mt-2 text-amber-900/80">
                      Quét các dòng đã duyệt để tìm cảnh báo theo quy tắc trước khi chấm điểm lại.
                    </div>
                  )}
                  <ApprovedConsistencyPanel
                    onApplied={() => refreshWorkspaceData({ list: true, detail: true, suggestions: true })}
                    onOpenRow={handleOpenAuditRow}
                  />
                </div>
              ) : null}
            </div>
          ) : null}
          {canSelectAcrossWorkspace ? (
            <div className="rounded-xl border border-blue-300 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-950 shadow-sm">
              Đã chọn tất cả {selectableVisibleItemIds.length} dòng trên trang này.
              <button
                type="button"
                onClick={selectAllAcrossWorkspace}
                className="ml-2 inline-flex items-center rounded-md border border-blue-600 bg-blue-600 px-2.5 py-1 font-bold text-white transition hover:bg-blue-700"
              >
                Chọn tất cả {formatNumber(totalItems)} dòng khớp bộ lọc hiện tại
              </button>
            </div>
          ) : null}
          {!countsExact && allVisibleSelected ? (
            <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs font-semibold text-blue-900">
              Đã chọn tất cả {selectableVisibleItemIds.length} dòng trên trang này.{' '}
              {countsPending
                ? 'Đang đếm tổng số dòng khớp bộ lọc…'
                : 'Chưa có tổng chính xác; tạm thời chỉ chọn được các dòng đang hiện.'}
            </div>
          ) : null}
          {allWorkspaceSelected ? (
            <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-950">
              Đã chọn tất cả {formatNumber(totalItems)} dòng khớp bộ lọc hiện tại của Không gian dịch.
            </div>
          ) : null}
        </div>
      </div>

      <div
        ref={workspaceListRef}
        tabIndex={-1}
        role="region"
        aria-label="Danh sách chuỗi"
        className="workspace-list-scrollbar order-3 min-h-0 flex-1 overflow-y-auto py-2 pr-3 pl-3 select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {initialListLoading ? (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Đang tải chuỗi…
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-sm text-muted-foreground">
            <FileText className="h-8 w-8 text-muted-foreground" />
            Không có chuỗi nào khớp bộ lọc tệp/trạng thái hiện tại.
          </div>
        ) : (
          <Virtuoso
            ref={virtuosoRef}
            className="h-full"
            data={visibleItems}
            computeItemKey={computeWorkspaceItemKey}
            increaseViewportBy={WORKSPACE_LIST_INCREASE_VIEWPORT_BY}
            overscan={WORKSPACE_LIST_OVERSCAN}
            itemContent={renderWorkspaceListItem}
          />
        )}
      </div>

      <AnimatePresence>
        {showBulkBar ? (
          <motion.div
            key="bulk-bar"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={{ type: 'spring', stiffness: 260, damping: 24 }}
            className="order-2 shrink-0 border-b border-border bg-secondary px-3 py-2"
          >
                <div className="flex flex-wrap items-center gap-1.5">
                  <div role="status" className="mr-auto text-sm font-semibold text-foreground">
                    {allWorkspaceSelected ? `Đã chọn tất cả ${formatNumber(selectedCount)} dòng khớp bộ lọc` : `Đã chọn ${formatNumber(selectedCount)}`}
                  </div>
	                    <button
	                      type="button"
	                      onClick={clearSelection}
	                      className={cn(compactActionButtonBase, actionButtonVariants.outline, 'min-h-8 shrink-0 gap-1.5 whitespace-nowrap px-2.5 py-1 normal-case tracking-normal')}
	                      title="Bỏ chọn hiện tại"
	                    >
                      <X className="h-4 w-4" />
                      Bỏ chọn
                    </button>
                    <motion.button
                      layout
	                      type="button"
	                      onClick={() => void handleBulkApproveBest()}
	                      disabled={allWorkspaceSelected || bulkApprovingBest || selectedApprovableIds.length === 0}
	                      className={cn(compactActionButtonBase, actionButtonVariants.primary, 'min-h-8 shrink-0 gap-1.5 whitespace-nowrap px-2.5 py-1 normal-case tracking-normal')}
	                      title="Duyệt phương án tốt nhất đã chấm điểm/đề xuất cho các dòng đã chọn. Máy chủ sẽ bỏ qua phương án không an toàn hoặc có điểm cũ."
	                    >
                      {bulkApprovingBest ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                      <span>{bulkApprovingBest ? 'Đang duyệt…' : 'Duyệt phương án tốt nhất'}</span>
                    </motion.button>
                    <motion.button
                      layout
	                      type="button"
	                      onClick={() => void handleBulkApprove()}
	                      disabled={allWorkspaceSelected || bulkApproving || selectedApprovableIds.length === 0}
	                      className={cn(compactActionButtonBase, actionButtonVariants.primary, 'min-h-8 shrink-0 gap-1.5 whitespace-nowrap px-2.5 py-1 normal-case tracking-normal')}
	                      title="Tự động duyệt"
	                    >
                      {bulkApproving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                      <span>{bulkApproving ? 'Đang duyệt…' : 'Tự động duyệt'}</span>
                    </motion.button>
                    {selectedUnapprovableIds.length > 0 ? (
                      <motion.button
                        layout
	                        type="button"
	                        onClick={() => void handleBulkUnapprove()}
	                        disabled={allWorkspaceSelected || bulkUnapproving}
	                        className={cn(compactActionButtonBase, actionButtonVariants.warning, 'min-h-8 shrink-0 gap-1.5 whitespace-nowrap px-2.5 py-1 normal-case tracking-normal')}
	                        title="Bỏ duyệt các chuỗi đã chọn"
	                      >
                        {bulkUnapproving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />}
                        <span>{bulkUnapproving ? 'Đang hoàn lại…' : 'Bỏ duyệt'}</span>
                      </motion.button>
                    ) : null}
                    <motion.button
                      layout
		                      type="button"
		                      onClick={() => void handleRunAiEvaluation()}
		                      disabled={bulkEvaluating || (!allWorkspaceSelected && selectedEvaluableIds.length === 0)}
		                      className={cn(compactActionButtonBase, actionButtonVariants.secondary, 'min-h-8 shrink-0 gap-1.5 whitespace-nowrap px-2.5 py-1 normal-case tracking-normal')}
		                      title="Chạy chấm điểm AI"
		                    >
                      {bulkEvaluating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                      <span>{bulkEvaluating ? 'Đang xếp hàng…' : 'Chạy chấm điểm AI'}</span>
                    </motion.button>
                    <motion.button
                      layout
		                      type="button"
		                      onClick={() => void handleRunAiEvaluationAndApprove()}
		                      disabled={bulkEvaluateApproving || (!allWorkspaceSelected && selectedReevaluationApprovalIds.length === 0)}
		                      className={cn(compactActionButtonBase, actionButtonVariants.primary, 'min-h-8 shrink-0 gap-1.5 whitespace-nowrap px-2.5 py-1 normal-case tracking-normal')}
		                      title="Chấm điểm lại các dòng đã chọn và duyệt phương án an toàn tốt nhất, kể cả các dòng đã duyệt"
		                    >
                      {bulkEvaluateApproving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                      <span>{bulkEvaluateApproving ? 'Đang xếp hàng…' : 'Chấm điểm + duyệt'}</span>
                    </motion.button>
                    <motion.button
                      layout
		                      type="button"
		                      onClick={() => void handleBatchAiTranslate()}
		                      disabled={bulkBatchTranslating || (!allWorkspaceSelected && selectedBatchTranslatableIds.length === 0)}
		                      className={cn(compactActionButtonBase, actionButtonVariants.ai, 'min-h-8 shrink-0 gap-1.5 whitespace-nowrap px-2.5 py-1 normal-case tracking-normal')}
		                      title="Dịch AI hàng loạt"
		                    >
                      {bulkBatchTranslating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                      <span>{bulkBatchTranslating ? 'Đang xếp hàng…' : 'Dịch AI hàng loạt'}</span>
                    </motion.button>
                    <motion.button
                      layout
	                      type="button"
	                      onClick={() => void handleBulkDelete()}
	                      disabled={bulkDeleting}
	                      className={cn(compactActionButtonBase, actionButtonVariants.destructive, 'min-h-8 shrink-0 gap-1.5 whitespace-nowrap px-2.5 py-1 normal-case tracking-normal')}
	                      title="Xóa các chuỗi đã chọn"
	                    >
                      {bulkDeleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                      <span>Xóa</span>
                    </motion.button>
                </div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <div className="order-4 shrink-0 border-t border-border bg-card px-3 py-2 text-sm text-muted-foreground">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex w-full items-center gap-1 text-xs text-muted-foreground">
            <span>
            Hiển thị <span className="font-semibold text-foreground">{formatNumber(visibleStart)}</span> đến{' '}
            <span className="font-semibold text-foreground">{formatNumber(visibleEnd)}</span>{' '}
            {countsExact ? (
              <>
                trên tổng <span className="font-semibold text-foreground">{formatNumber(totalItems)}</span> kết quả
              </>
            ) : countsPending ? (
              <>
                đang đếm tổng<span className="ml-1 text-blue-600">...</span>
              </>
            ) : (
              <span
                title={
                  countsUnavailable
                    ? 'Tạm thời chưa có tổng số chính xác; trang hiện tại vẫn dùng được.'
                    : 'Trang này chưa có tổng số chính xác; trang hiện tại vẫn dùng được.'
                }
              >
                chưa có tổng
              </span>
            )}
            </span>
            <label className="ml-auto flex shrink-0 items-center gap-2 text-xs font-semibold text-muted-foreground">
              Số dòng
              <input
                type="number"
                min={WORKSPACE_MIN_PAGE_SIZE}
                max={WORKSPACE_MAX_PAGE_SIZE}
                value={pageSizeValue}
                onChange={(event) => setPageSizeValue(event.target.value)}
                onBlur={applyPageSizeValue}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.currentTarget.blur();
                  }
                }}
                className="h-8 w-16 rounded-lg border border-border bg-background px-2 text-center font-bold tabular-nums text-foreground outline-none focus:border-blue-400"
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => goToWorkspacePage(1)}
              disabled={workspacePage <= 1 || workspaceRefreshing}
              className="inline-flex size-8 items-center justify-center rounded-lg border border-border bg-background text-xs font-bold text-foreground transition hover:border-blue-300 disabled:cursor-not-allowed disabled:opacity-45"
              aria-label="Đến trang đầu"
              title="Trang đầu"
            >
              <ChevronsLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => goToWorkspacePage(workspacePage - 1)}
              disabled={workspacePage <= 1 || workspaceRefreshing}
              className="inline-flex size-8 items-center justify-center rounded-lg border border-border bg-background text-xs font-bold text-foreground transition hover:border-blue-300 disabled:cursor-not-allowed disabled:opacity-45"
              aria-label="Đến trang trước"
              title="Trang trước"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <label className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
              Trang
              <input
                type="number"
                min={1}
                max={workspaceTotalPages}
                value={pageJumpValue}
                onChange={(event) => setPageJumpValue(event.target.value)}
                onBlur={applyPageJumpValue}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.currentTarget.blur();
                  }
                }}
                className="h-8 w-16 rounded-lg border border-border bg-background px-2 text-center font-bold tabular-nums text-foreground outline-none focus:border-blue-400"
              />
            </label>
            <span className="mr-1 text-xs tabular-nums text-muted-foreground">/ {formatNumber(workspaceTotalPages)}</span>
            <button
              type="button"
              onClick={() => goToWorkspacePage(workspacePage + 1)}
              disabled={workspacePage >= workspaceTotalPages || workspaceRefreshing}
              className="inline-flex size-8 items-center justify-center rounded-lg border border-border bg-background text-xs font-bold text-foreground transition hover:border-blue-300 disabled:cursor-not-allowed disabled:opacity-45"
              aria-label="Đến trang tiếp"
              title="Trang tiếp"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => goToWorkspacePage(workspaceTotalPages)}
              disabled={workspacePage >= workspaceTotalPages || workspaceRefreshing}
              className="inline-flex size-8 items-center justify-center rounded-lg border border-border bg-background text-xs font-bold text-foreground transition hover:border-blue-300 disabled:cursor-not-allowed disabled:opacity-45"
              aria-label="Đến trang cuối"
              title="Trang cuối"
            >
              <ChevronsRight className="h-4 w-4" />
            </button>
            {workspaceRefreshing ? (
              <span role="status" title="Đang làm mới" className="ml-1 text-blue-700">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span className="sr-only">Đang làm mới</span>
              </span>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}
