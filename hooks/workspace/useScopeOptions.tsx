import { useMemo } from 'react';
import { FolderOpen, Gamepad2, Puzzle } from 'lucide-react';
import { formatPackLabel } from '@/app/workspace/_lib/labels';
import type { WorkspacePackMultiSelectOption } from '@/components/workspace/WorkspacePackMultiSelect';
import type { WorkspaceScopeOption } from '@/components/workspace/WorkspaceScopeSelect';
import type { WorkspaceOptionFile, WorkspaceOptionProject } from '@/hooks/workspace/useWorkspaceScope';
import { formatNumber } from '@/lib/format-number';

/** The choices of the scope menus in the toolbar: project kind, packs, mod projects and mod files. */
export function useScopeOptions({
  projectOptions,
  fileOptions,
  approvedCountsByFile,
}: {
  projectOptions: WorkspaceOptionProject[];
  fileOptions: WorkspaceOptionFile[];
  approvedCountsByFile: Record<string, number> | null;
}) {
  const workspaceKindOptions = useMemo<WorkspaceScopeOption[]>(
    () => [
      {
        id: 'vanilla',
        label: 'Game gốc',
        description: 'Chuỗi của game gốc và các pack DLC chính thức, lấy từ Từ điển',
        icon: <Gamepad2 className="h-4 w-4" />,
      },
      {
        id: 'mod',
        label: 'Mod tùy chỉnh',
        description: 'Không gian dịch mod theo từng dự án',
        icon: <Puzzle className="h-4 w-4" />,
      },
    ],
    []
  );
  const vanillaPackOptions = useMemo<WorkspacePackMultiSelectOption[]>(
    () =>
      fileOptions.map((option) => ({
        id: option.sourceScopeKey,
        label: formatPackLabel(option.sourceScopeKey),
        description: `${option.sourceScopeKey === 'BASE_GAME' ? 'Chuỗi gốc của game' : option.sourceScopeKey} · ${formatNumber(
          // The counts route omits files with no approved rows, so a loaded map means 0 when absent.
          approvedCountsByFile ? (approvedCountsByFile[option.id] ?? 0) : (option.approvedCount ?? 0)
        )} đã duyệt`,
        icon: <Gamepad2 className="h-4 w-4" />,
      })),
    [approvedCountsByFile, fileOptions]
  );
  const modProjectOptions = useMemo<WorkspaceScopeOption[]>(
    () =>
      projectOptions.map((option) => ({
        id: option.id,
        label: option.name,
        description: option.kind === 'mod' ? option.key : option.kind,
        icon: <Puzzle className="h-4 w-4" />,
      })),
    [projectOptions]
  );
  const modFileOptions = useMemo<WorkspaceScopeOption[]>(
    () =>
      fileOptions.map((option) => ({
        id: option.id,
        label: option.title,
        description: option.slug,
        icon: <FolderOpen className="h-4 w-4" />,
      })),
    [fileOptions]
  );

  return { workspaceKindOptions, vanillaPackOptions, modProjectOptions, modFileOptions };
}
