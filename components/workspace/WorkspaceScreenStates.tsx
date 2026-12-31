import type { Dispatch, SetStateAction } from 'react';
import { AlertCircle, BookOpen, CheckSquare, Download, RefreshCcw, X } from 'lucide-react';
import { WorkspaceEmptyState } from '@/components/workspace/WorkspaceEmptyState';
import { WorkspaceProgressOverlay } from '@/components/workspace/WorkspaceProgressOverlay';
import type { useWorkspaceScope, WorkspaceOptionFile } from '@/hooks/workspace/useWorkspaceScope';
import type { WorkspaceScreenState } from '@/hooks/workspace/useWorkspaceScreenState';
import type { ResolvedWorkspaceScope } from '@/types';

type WorkspaceScreenStatesProps = {
  workspaceScreenState: WorkspaceScreenState;
  hasLoadedList: boolean;
  activeErrorMessage: string | null;
  handleRetryWorkspaceSync: () => void;
  showWorkspaceEmpty: boolean;
  isVanillaWithNoSelectedPacks: boolean;
  workspaceScopeDebug: {
    headline: string | null;
    projectName: string;
    fileTitle: string;
    sourceRows: number;
    projectedRows: number;
    filteredRows: number;
    resolvedScope: ResolvedWorkspaceScope | null;
  } | null;
  setAllWorkspaceSelected: Dispatch<SetStateAction<boolean>>;
  setSelectedIds: Dispatch<SetStateAction<string[]>>;
  fileOptions: WorkspaceOptionFile[];
} & Pick<ReturnType<typeof useWorkspaceScope>, 'workspaceKind' | 'setSelectedPackKeys' | 'clearFilters'>;

export function WorkspaceScreenStates({
  workspaceScreenState,
  hasLoadedList,
  activeErrorMessage,
  handleRetryWorkspaceSync,
  showWorkspaceEmpty,
  isVanillaWithNoSelectedPacks,
  workspaceScopeDebug,
  workspaceKind,
  setAllWorkspaceSelected,
  setSelectedIds,
  setSelectedPackKeys,
  fileOptions,
  clearFilters,
}: WorkspaceScreenStatesProps) {
  return (
    <>
      {workspaceScreenState === 'empty_mod_scope' ? (
        <WorkspaceEmptyState
          title="Chưa có dự án mod tùy chỉnh"
          description="Không gian dịch đã sẵn sàng dịch mod, nhưng chưa có dự án mod tùy chỉnh nào để mở. Hãy tạo một dự án ở trang Dự án, rồi quay lại đây để dịch các chuỗi của nó."
          icon={<BookOpen className="h-10 w-10 text-muted-foreground" />}
          actions={[
            {
              label: 'Đến trang Dự án',
              href: '/projects',
              icon: <CheckSquare className="h-4 w-4" />,
            },
          ]}
        />
      ) : null}

      {workspaceScreenState === 'empty_mod_project' ? (
        <WorkspaceEmptyState
          title="Dự án này chưa có tệp nào"
          description="Hãy tải lên tệp nguồn của mod ở trang Dự án, rồi quay lại đây để dịch các chuỗi của nó. Bạn cũng có thể chọn một dự án khác ở thanh phía trên."
          icon={<BookOpen className="h-10 w-10 text-muted-foreground" />}
          actions={[
            {
              label: 'Đến trang Dự án',
              href: '/projects',
              icon: <CheckSquare className="h-4 w-4" />,
            },
          ]}
        />
      ) : null}

      {(workspaceScreenState === 'loading' || workspaceScreenState === 'scope_unresolved') && !hasLoadedList ? (
        <WorkspaceProgressOverlay
          title="Đang chuẩn bị Không gian dịch"
          description="Đang xác định phạm vi đã chọn và tải các dòng dịch hiện tại của tệp dự án này."
        />
      ) : null}

      {workspaceScreenState === 'syncing' ? (
        <WorkspaceProgressOverlay
          title="Đang đồng bộ Không gian dịch"
          description="Đang đưa chuỗi bản tiếng Anh vào phạm vi đã chọn; danh sách sẽ làm mới khi đồng bộ xong."
        />
      ) : null}

      {workspaceScreenState === 'error' ? (
        <WorkspaceEmptyState
          title="Không tải được Không gian dịch"
          description={activeErrorMessage || 'Không tải được Không gian dịch cho phạm vi đã chọn.'}
          icon={<AlertCircle className="h-10 w-10 text-rose-700" />}
          actions={[
            {
              label: 'Tải lại Không gian dịch',
              onClick: handleRetryWorkspaceSync,
              icon: <RefreshCcw className="h-4 w-4" />,
              tone: 'secondary',
            },
          ]}
        />
      ) : null}

      {showWorkspaceEmpty ? (
        <WorkspaceEmptyState
          title={
            isVanillaWithNoSelectedPacks
              ? 'Chưa chọn pack nào'
              : workspaceScreenState === 'empty_filtered'
              ? 'Không có dòng nào khớp bộ lọc hiện tại'
              : workspaceScreenState === 'empty_unsynced'
                ? 'Cần dòng bản tiếng Anh từ Từ điển'
                : 'Không tìm thấy dòng bản tiếng Anh nào trong Từ điển'
          }
          description={
            isVanillaWithNoSelectedPacks
              ? 'Không gian dịch đang lấy dòng bản tiếng Anh từ Từ điển, nhưng hiện không có pack nào được chọn. Hãy chọn tất cả pack hoặc chọn một vài pack để tiếp tục.'
              : workspaceScreenState === 'empty_filtered'
              ? 'Phạm vi Không gian dịch này có dòng, nhưng bộ lọc pack, trạng thái hoặc tìm kiếm hiện tại đang ẩn chúng. Xóa bộ lọc để hiện lại các dòng.'
              : workspaceScreenState === 'empty_unsynced'
                ? 'Phạm vi game gốc này chưa có dòng bản tiếng Anh nào từ Từ điển. Hãy tải lên CSV của Desktop Extractor, rồi quay lại đây để dịch.'
                : 'Phạm vi Không gian dịch này chưa có dòng bản tiếng Anh nào từ Từ điển. Hãy nhập các dòng bản tiếng Anh trước khi tạo bản dịch tiếng Việt.'
          }
          detailCard={
            workspaceScopeDebug ? (
              <div className="w-full max-w-xl rounded-xl border border-border bg-card/80 p-4 text-left">
                {workspaceScopeDebug.headline ? (
                  <p className="mb-3 text-sm font-semibold text-amber-800">{workspaceScopeDebug.headline}</p>
                ) : null}
                <div className="grid gap-2 text-xs text-muted-foreground sm:grid-cols-2">
                  <div>
                    <span className="text-muted-foreground">Dự án:</span> {workspaceScopeDebug.projectName}
                  </div>
                  <div>
                    <span className="text-muted-foreground">Tệp:</span> {workspaceScopeDebug.fileTitle}
                  </div>
                  <div>
                    <span className="text-muted-foreground">Dòng trong phạm vi:</span> {workspaceScopeDebug.projectedRows}
                  </div>
                  <div>
                    <span className="text-muted-foreground">Dòng đang hiện:</span> {workspaceScopeDebug.filteredRows}
                  </div>
                  {workspaceKind === 'vanilla' ? (
                    <div>
                      <span className="text-muted-foreground">Dòng bản tiếng Anh:</span> {workspaceScopeDebug.sourceRows}
                    </div>
                  ) : null}
                  <div>
                    <span className="text-muted-foreground">Khóa phạm vi:</span> {workspaceScopeDebug.resolvedScope?.sourceScopeKey ?? 'Không rõ'}
                  </div>
                </div>
              </div>
            ) : null
          }
          actions={
            workspaceScreenState === 'empty_filtered' || isVanillaWithNoSelectedPacks
              ? [
                  {
                    label: isVanillaWithNoSelectedPacks ? 'Chọn tất cả pack' : 'Xóa bộ lọc',
                    onClick: () => {
                      setAllWorkspaceSelected(false);
                      setSelectedIds([]);
                      if (isVanillaWithNoSelectedPacks) {
                        setSelectedPackKeys(fileOptions.map((file) => file.sourceScopeKey));
                      } else {
                        clearFilters();
                      }
                    },
                    icon: <X className="h-4 w-4" />,
                  },
                  {
                    label: workspaceKind === 'vanilla' ? 'Đến Từ điển' : 'Đến trang Dự án',
                    href: workspaceKind === 'vanilla' ? '/dictionary' : '/projects',
                    icon: <CheckSquare className="h-4 w-4" />,
                    tone: 'secondary',
                  },
                ]
              : workspaceKind === 'vanilla'
                ? [
                    {
                      label: 'Tải lên CSV Từ điển',
                      href: '/upload',
                      icon: <Download className="h-4 w-4" />,
                    },
                    {
                      label: 'Đến Từ điển',
                      href: '/dictionary',
                      icon: <CheckSquare className="h-4 w-4" />,
                      tone: 'secondary',
                    },
                  ]
              : [
                  {
                    label: 'Đến trang Tải lên',
                    href: '/upload',
                    icon: <RefreshCcw className="h-4 w-4" />,
                  },
                  {
                    label: 'Đến trang Dự án',
                    href: '/projects',
                    icon: <CheckSquare className="h-4 w-4" />,
                    tone: 'secondary',
                  },
                ]
          }
        />
      ) : null}
    </>
  );
}
