import { CheckCircle2, Download, Loader2 } from 'lucide-react';
import { actionButtonVariants, compactActionButtonBase } from '@/app/workspace/_lib/constants';
import { cn } from '@/lib/utils';
import type { ProjectKind } from '@/types';

type WorkspaceExportMenuProps = {
  exportingFormat: 'package' | 'stbl' | 'test' | null;
  exportFileId: string | null;
  bundleFileIds: string[];
  workspaceKind: ProjectKind;
  optionsLoading: boolean;
  selectingApprovedPacks: boolean;
  selectApprovedPacks: () => Promise<void>;
  approvedPackCount: number;
  modOverrideExport: boolean;
  pickModPackageForExport: (test: boolean) => void;
  downloadWorkspaceExport: (format: 'package' | 'stbl', test?: boolean) => Promise<void>;
};

export function WorkspaceExportMenu({
  exportingFormat,
  exportFileId,
  bundleFileIds,
  workspaceKind,
  optionsLoading,
  selectingApprovedPacks,
  selectApprovedPacks,
  approvedPackCount,
  modOverrideExport,
  pickModPackageForExport,
  downloadWorkspaceExport,
}: WorkspaceExportMenuProps) {
  return (
    <>
    <button
      type="button"
      popoverTarget="workspace-export-menu"
      aria-haspopup="true"
      className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-border bg-background px-3 text-xs font-bold text-foreground transition hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [anchor-name:--workspace-export]"
    >
      {exportingFormat !== null ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
      {exportingFormat !== null ? 'Đang xuất…' : 'Xuất'}
    </button>
    <div
      id="workspace-export-menu"
      popover="auto"
      role="group"
      aria-label="Xuất"
      className="w-72 flex-col gap-2 rounded-xl border border-border bg-card p-3 text-foreground shadow-lg m-auto [&:popover-open]:flex supports-[position-area:bottom]:m-0 supports-[position-area:bottom]:mt-2 supports-[position-area:bottom]:[inset:auto] [position-anchor:--workspace-export] [position-area:bottom_span-left]"
    >
      {exportFileId ? null : (
        <span className="text-xs text-muted-foreground">
          {bundleFileIds.length > 1
            ? `${bundleFileIds.length} pack trong một .package; STBL chỉ xuất được một pack`
            : 'Chọn pack để xuất'}
        </span>
      )}
      {workspaceKind === 'vanilla' ? (
        <button
          type="button"
          disabled={optionsLoading || exportingFormat !== null || selectingApprovedPacks}
          onClick={() => void selectApprovedPacks()}
          title="Chỉ chọn các pack có bản dịch đã duyệt"
          className={cn(
            compactActionButtonBase,
            actionButtonVariants.outline,
            'whitespace-nowrap normal-case tracking-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'
          )}
        >
          <CheckCircle2 className="h-4 w-4" />
          Pack đã duyệt ({approvedPackCount})
        </button>
      ) : null}
      {(
        [
          { format: 'package', label: 'Tải xuống .package', variant: actionButtonVariants.primary },
          { format: 'stbl', label: 'Tải xuống STBL', variant: actionButtonVariants.outline },
        ] as const
      ).map(({ format, label, variant }) => (
        <button
          key={format}
          type="button"
          disabled={
            (!exportFileId && !(format === 'package' && bundleFileIds.length > 1)) ||
            exportingFormat !== null
          }
          onClick={() =>
            format === 'package' && modOverrideExport
              ? pickModPackageForExport(false)
              : void downloadWorkspaceExport(format)
          }
          title={
            format === 'package' && modOverrideExport
              ? 'Chọn file .package gốc của mod. Bản xuất đè đúng bảng chuỗi tiếng Anh của mod.'
              : undefined
          }
          className={cn(
            compactActionButtonBase,
            variant,
            'whitespace-nowrap normal-case tracking-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'
          )}
        >
          {exportingFormat === format ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Download className="h-4 w-4" />
          )}
          {label}
        </button>
      ))}
      <button
        type="button"
        disabled={(!exportFileId && bundleFileIds.length <= 1) || exportingFormat !== null}
        onClick={() =>
          modOverrideExport ? pickModPackageForExport(true) : void downloadWorkspaceExport('package', true)
        }
        title={
          'Thêm [key] vào đầu mỗi chuỗi để kiểm tra trong game chuỗi nào đã dịch. Không phát hành bản này.' +
          (modOverrideExport ? ' Chọn file .package gốc của mod.' : '')
        }
        className={cn(
          compactActionButtonBase,
          actionButtonVariants.outline,
          'whitespace-nowrap normal-case tracking-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'
        )}
      >
        {exportingFormat === 'test' ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Download className="h-4 w-4" />
        )}
        .package thử nghiệm
      </button>
    </div>
    </>
  );
}
