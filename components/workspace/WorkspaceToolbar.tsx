import { keepDraft, mayLeavePage } from '@/lib/command-palette';
import type { ComponentProps, Dispatch, RefObject, SetStateAction } from 'react';
import Link from 'next/link';
import {
  BookOpen,
  CheckCircle2,
  Eye,
  FileDiff,
  FileText,
  FolderOpen,
  Gamepad2,
  Languages,
  MoveHorizontal,
  Puzzle,
  Redo2,
  Search,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import { aiScoreFilterOptions, getAiScoreFilterLabel } from '@/app/workspace/_lib/labels';
import { WorkspaceExportMenu } from '@/components/workspace/WorkspaceExportMenu';
import { WorkspacePackMultiSelect, type WorkspacePackMultiSelectOption } from '@/components/workspace/WorkspacePackMultiSelect';
import { WorkspaceScopeSelect, type WorkspaceScopeOption } from '@/components/workspace/WorkspaceScopeSelect';
import type { WorkspaceListItem } from '@/contracts/workspace';
import type { useFindReplace } from '@/hooks/workspace/useFindReplace';
import type { useWorkspaceEditHistory } from '@/hooks/workspace/useWorkspaceEditHistory';
import type {
  useWorkspaceScope,
  WorkspaceAiScoreFilter,
  WorkspaceContentFilter,
  WorkspaceSort,
} from '@/hooks/workspace/useWorkspaceScope';
import type { ProjectKind } from '@/types';

type WorkspaceToolbarProps = {
  workspaceHeadingRef: RefObject<HTMLHeadingElement | null>;
  workspaceKindOptions: WorkspaceScopeOption[];
  optionsError: string | null;
  vanillaPackOptions: WorkspacePackMultiSelectOption[];
  modProjectOptions: WorkspaceScopeOption[];
  modFileOptions: WorkspaceScopeOption[];
  clearSelection: () => void;
  setSelectedId: Dispatch<SetStateAction<string | null>>;
  changePackSelection: (nextValues: string[]) => void;
  refreshApprovedCounts: () => Promise<Record<string, number>>;
  initialListLoading: boolean;
  items: WorkspaceListItem[];
} & ComponentProps<typeof WorkspaceExportMenu> &
  Pick<
    ReturnType<typeof useWorkspaceScope>,
    | 'setWorkspaceKind'
    | 'selectedPackKeys'
    | 'selectedProjectId'
    | 'setSelectedProjectId'
    | 'selectedFileId'
    | 'setSelectedFileId'
    | 'aiScoreFilter'
    | 'setAiScoreFilter'
    | 'contentFilter'
    | 'setContentFilter'
    | 'sortOrder'
    | 'setSortOrder'
  > &
  Pick<
    ReturnType<typeof useWorkspaceEditHistory>,
    | 'setHistoryStack'
    | 'setFutureStack'
    | 'setPendingTextOverrides'
    | 'showReplaceHistoryControls'
    | 'handleUndo'
    | 'canUndo'
    | 'handleRedo'
    | 'canRedo'
  > &
  Pick<ReturnType<typeof useFindReplace>, 'setReplaceModalOpen' | 'openFindReplaceModal'>;

export function WorkspaceToolbar({
  workspaceHeadingRef,
  workspaceKind,
  setWorkspaceKind,
  workspaceKindOptions,
  clearSelection,
  setSelectedId,
  setHistoryStack,
  setFutureStack,
  setPendingTextOverrides,
  setReplaceModalOpen,
  selectedPackKeys,
  vanillaPackOptions,
  optionsLoading,
  optionsError,
  changePackSelection,
  refreshApprovedCounts,
  selectedProjectId,
  setSelectedProjectId,
  modProjectOptions,
  selectedFileId,
  setSelectedFileId,
  modFileOptions,
  exportingFormat,
  exportFileId,
  bundleFileIds,
  selectingApprovedPacks,
  selectApprovedPacks,
  approvedPackCount,
  modOverrideExport,
  pickModPackageForExport,
  downloadWorkspaceExport,
  aiScoreFilter,
  setAiScoreFilter,
  contentFilter,
  setContentFilter,
  sortOrder,
  setSortOrder,
  openFindReplaceModal,
  initialListLoading,
  items,
  showReplaceHistoryControls,
  handleUndo,
  canUndo,
  handleRedo,
  canRedo,
}: WorkspaceToolbarProps) {
  return (
    <div className="shrink-0 rounded-2xl border border-border bg-card px-4 py-2.5 shadow-2xl shadow-black/20">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h1
            data-dialog-return
            ref={workspaceHeadingRef}
            tabIndex={-1}
            className="rounded-md text-lg font-black tracking-tight text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            Không gian Việt hóa The Sims 4
          </h1>

        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <WorkspaceScopeSelect
            value={workspaceKind}
            options={workspaceKindOptions}
            placeholder="Chọn loại Không gian dịch"
            leadingIcon={<BookOpen className="h-4 w-4" />}
            // Without the options a change of kind would drop the project, file and packs from the URL.
            disabled={optionsLoading || Boolean(optionsError)}
            className="min-w-[190px]"
            onChange={(nextValue) => {
              if (!nextValue || !mayLeavePage()) return;
              clearSelection();
              setSelectedId(null);
              setHistoryStack([]);
              setFutureStack([]);
              setPendingTextOverrides({});
              setReplaceModalOpen(false);
              setWorkspaceKind(nextValue as ProjectKind);
            }}
          />

          {workspaceKind === 'vanilla' ? (
            <WorkspacePackMultiSelect
              values={selectedPackKeys}
              options={vanillaPackOptions}
              placeholder={optionsLoading ? 'Đang tải pack…' : 'Chọn pack'}
              leadingIcon={<Gamepad2 className="h-4 w-4" />}
              disabled={optionsLoading || vanillaPackOptions.length === 0}
              className="min-w-[220px]"
              onChange={(nextValues) => {
                if (mayLeavePage()) changePackSelection(nextValues);
              }}
              onOpen={() => void refreshApprovedCounts().catch(() => undefined)}
            />
          ) : (
            <div className="flex w-full min-w-0 flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
              <WorkspaceScopeSelect
                value={selectedProjectId}
                options={modProjectOptions}
                placeholder={optionsLoading ? 'Đang tải dự án…' : 'Chọn dự án'}
                leadingIcon={<Puzzle className="h-4 w-4" />}
                disabled={optionsLoading || modProjectOptions.length === 0}
                className="min-w-[220px] sm:max-w-[320px]"
                onChange={(nextValue) => {
                  if (!mayLeavePage()) return;
                  clearSelection();
                  setSelectedId(null);
                  setHistoryStack([]);
                  setFutureStack([]);
                  setPendingTextOverrides({});
                  setReplaceModalOpen(false);
                  setSelectedProjectId(nextValue);
                }}
              />

              <WorkspaceScopeSelect
                value={selectedFileId}
                options={modFileOptions}
                placeholder="Chọn tệp"
                leadingIcon={<FolderOpen className="h-4 w-4" />}
                disabled={optionsLoading || modFileOptions.length === 0}
                className="min-w-[200px] sm:max-w-[320px]"
                onChange={(nextValue) => {
                  if (!mayLeavePage()) return;
                  clearSelection();
                  setSelectedId(null);
                  setHistoryStack([]);
                  setFutureStack([]);
                  setPendingTextOverrides({});
                  setReplaceModalOpen(false);
                  setSelectedFileId(nextValue);
                }}
              />
            </div>
          )}

          {workspaceKind === 'vanilla' || selectedFileId ? (
            <WorkspaceExportMenu
              exportingFormat={exportingFormat}
              exportFileId={exportFileId}
              bundleFileIds={bundleFileIds}
              workspaceKind={workspaceKind}
              optionsLoading={optionsLoading}
              selectingApprovedPacks={selectingApprovedPacks}
              selectApprovedPacks={selectApprovedPacks}
              approvedPackCount={approvedPackCount}
              modOverrideExport={modOverrideExport}
              pickModPackageForExport={pickModPackageForExport}
              downloadWorkspaceExport={downloadWorkspaceExport}
            />
          ) : null}
        </div>
      </div>

      <div className="mt-2 flex flex-col gap-2 border-t border-border/50 pt-2 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex flex-wrap items-center gap-1">
            <WorkspaceScopeSelect
              value={aiScoreFilter}
              options={aiScoreFilterOptions.map((f) => ({
                id: f,
                label: getAiScoreFilterLabel(f),
                icon: <Sparkles className="h-4 w-4" />,
              }))}
              placeholder="Điểm AI"
              leadingIcon={<Sparkles className="h-4 w-4" />}
              className="min-w-[140px] xl:min-w-[180px]"
              onChange={(nextValue) => {
                clearSelection();
                setAiScoreFilter(nextValue as WorkspaceAiScoreFilter);
              }}
            />
            <WorkspaceScopeSelect
              value={contentFilter}
              options={[
                { id: 'all', label: 'Tất cả dòng', icon: <CheckCircle2 className="h-4 w-4" /> },
                { id: 'empty', label: 'Dòng trống', icon: <X className="h-4 w-4" /> },
                { id: 'has_content', label: 'Dòng đã dịch', icon: <FileText className="h-4 w-4" /> },
                // Filtered on the server with the same rules as the row badges (domain/review-signals/review-signals.ts).
                { id: 'long_target', label: 'Dài bất thường so với EN', icon: <MoveHorizontal className="h-4 w-4" /> },
                { id: 'same_as_source', label: 'VI trùng EN', icon: <Languages className="h-4 w-4" /> },
              ]}
              placeholder="Bộ lọc nội dung"
              leadingIcon={<FileText className="h-4 w-4" />}
              className="min-w-[140px] xl:min-w-[180px]"
              onChange={(nextValue) => {
                clearSelection();
                setContentFilter(nextValue as WorkspaceContentFilter);
              }}
            />
            <WorkspaceScopeSelect
              value={sortOrder}
              options={[
                { id: 'default', label: 'Thứ tự gốc', icon: <FileText className="h-4 w-4" /> },
                // Server-side score (services/workspace-visibility.ts): strings players meet most come first.
                { id: 'visibility', label: 'Người chơi thấy nhiều nhất trước', icon: <Eye className="h-4 w-4" /> },
              ]}
              placeholder="Sắp xếp"
              leadingIcon={<Eye className="h-4 w-4" />}
              className="min-w-[140px] xl:min-w-[180px]"
              onChange={(nextValue) => {
                clearSelection();
                setSortOrder(nextValue as WorkspaceSort);
              }}
            />
          </div>

        </div>

        <div className="flex flex-wrap items-center justify-end gap-3">
          <Link
            href="/workspace/source-changes"
            onClick={keepDraft}
            lang="vi"
            className="inline-flex h-9 items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 text-xs font-bold text-foreground transition hover:-translate-y-0.5 hover:border-blue-400/30 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            title="Dòng có bản tiếng Anh đổi sau khi đã lưu bản dịch"
          >
            <FileDiff className="h-4 w-4" aria-hidden="true" />
            EN đã đổi
          </Link>
          <button
            type="button"
            onClick={openFindReplaceModal}
            disabled={initialListLoading || items.length === 0}
            className="inline-flex h-9 items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 text-xs font-bold text-foreground transition-all hover:-translate-y-0.5 hover:border-blue-400/30 hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
            title="Tìm và thay thế (Ctrl+H hoặc Ctrl+F)"
          >
            <Search className="h-4 w-4" />
            Tìm và thay thế
          </button>

          {showReplaceHistoryControls ? (
            <div
              className="flex items-center gap-1 rounded-xl border border-border bg-card/30 p-1"
              aria-label="Điều khiển lịch sử Tìm và thay thế"
            >
              <button
                type="button"
                onClick={handleUndo}
                disabled={!canUndo}
                className="flex h-8 w-10 items-center justify-center rounded-lg text-foreground transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-30"
                title="Hoàn tác thay đổi Tìm và thay thế gần nhất"
                aria-label="Hoàn tác thay đổi Tìm và thay thế"
              >
                <Undo2 className="h-4 w-4" />
              </button>
              <div className="h-4 w-px bg-border/50" />
              <button
                type="button"
                onClick={handleRedo}
                disabled={!canRedo}
                className="flex h-8 w-10 items-center justify-center rounded-lg text-foreground transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-30"
                title="Làm lại thay đổi Tìm và thay thế gần nhất"
                aria-label="Làm lại thay đổi Tìm và thay thế"
              >
                <Redo2 className="h-4 w-4" />
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
