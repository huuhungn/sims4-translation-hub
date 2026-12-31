import { useState, type Dispatch, type SetStateAction } from 'react';
import * as workspaceApi from '@/app/workspace/_lib/workspace-api';
import type { useWorkspaceScope, WorkspaceOptionFile } from '@/hooks/workspace/useWorkspaceScope';

/** Exports the approved rows of the open file or of several packs, and saves the file in the browser. */
export function useWorkspaceExport({
  workspaceKind,
  selectedPackKeys,
  fileOptions,
  exportFileId,
  setErrorMessage,
  setSuccessMessage,
}: Pick<ReturnType<typeof useWorkspaceScope>, 'workspaceKind' | 'selectedPackKeys'> & {
  fileOptions: WorkspaceOptionFile[];
  exportFileId: string | null;
  setErrorMessage: Dispatch<SetStateAction<string | null>>;
  setSuccessMessage: Dispatch<SetStateAction<string | null>>;
}) {
  const [exportingFormat, setExportingFormat] = useState<'package' | 'stbl' | 'test' | null>(null);
  // Several selected packs export together as one .package (STBL stays one file per pack).
  const bundleFileIds =
    workspaceKind === 'vanilla' && selectedPackKeys.length > 1
      ? selectedPackKeys.flatMap((key) => fileOptions.find((option) => option.sourceScopeKey === key)?.id ?? [])
      : [];
  // A mod ships as an override of its own string tables, which only the mod's .package names, so ask for that file.
  const modOverrideExport = workspaceKind === 'mod';
  const pickModPackageForExport = (test: boolean) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.package';
    input.onchange = () => {
      const modPackage = input.files?.[0];
      if (modPackage) void downloadWorkspaceExport('package', test, modPackage);
    };
    input.click();
  };
  const downloadWorkspaceExport = async (format: 'package' | 'stbl', test = false, modPackage?: File) => {
    const bundle = format === 'package' && bundleFileIds.length > 1;
    if ((!exportFileId && !bundle) || exportingFormat) return;

    setExportingFormat(test ? 'test' : format);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const target = bundle
        ? `file_ids=${bundleFileIds.map(encodeURIComponent).join(',')}`
        : `file_id=${encodeURIComponent(exportFileId ?? '')}`;
      const response = await workspaceApi.requestExport(
        target,
        format,
        test,
        modPackage ? { fileId: exportFileId ?? '', modPackage } : null
      );

      const blob = await response.blob();
      const filename =
        /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ??
        `translated_strings.${format}`;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);

      const warningCount = Number(response.headers.get('x-export-warning-count') ?? 0);
      const packCount = response.headers.get('x-export-pack-count');
      const skippedPacks = response.headers.get('x-export-skipped-packs')?.split(',').filter(Boolean) ?? [];
      // The slug list header is capped, so the count header is authoritative for the total.
      const skippedCount = Number(response.headers.get('x-export-skipped-count') ?? skippedPacks.length);
      setSuccessMessage(
        `Đã xuất ${response.headers.get('x-export-record-count') ?? '0'} bản ghi` +
          (packCount ? ` từ ${packCount} pack` : '') +
          ` vào ${filename}.` +
          (warningCount > 0 ? ` ${warningCount} cảnh báo kiểm tra trước khi xuất.` : '') +
          (skippedCount > 5
            ? ` Bỏ qua ${skippedCount} pack không có chuỗi đã duyệt.`
            : skippedPacks.length > 0
              ? ` Bỏ qua (không có chuỗi đã duyệt): ${skippedPacks.join(', ')}.`
              : '')
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Xuất thất bại.');
    } finally {
      setExportingFormat(null);
    }
  };

  return { exportingFormat, bundleFileIds, modOverrideExport, pickModPackageForExport, downloadWorkspaceExport };
}
