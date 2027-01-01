import { useCallback, useEffect, useMemo, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { WorkspaceListItem } from '@/contracts/workspace';
import type { useWorkspaceEditHistory } from '@/hooks/workspace/useWorkspaceEditHistory';
import type { previewReplace, ReplacePreview, ReplacePreviewRow } from '@/lib/workspace-replace-preview';

const TYPING_PAUSE_MS = 200;
const PREVIEW_TIMEOUT_MS = 8_000;

type PreviewRequest = Parameters<typeof previewReplace>;
type PreviewAnswer = { preview?: ReplacePreview; error?: string };

/** Find and replace in the ticked rows, or in all loaded rows: the fields of the dialog, its preview and the save. */
export function useFindReplace({
  items,
  selectedIdSet,
  listLoadingRef,
  setErrorMessage,
  saveReplacements,
}: Pick<ReturnType<typeof useWorkspaceEditHistory>, 'saveReplacements'> & {
  items: WorkspaceListItem[];
  selectedIdSet: Set<string>;
  listLoadingRef: RefObject<boolean>;
  setErrorMessage: Dispatch<SetStateAction<string | null>>;
}) {
  const [replaceModalOpen, setReplaceModalOpen] = useState(false);
  const [findWhat, setFindWhat] = useState('');
  const [replaceWith, setReplaceWith] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [regex, setRegex] = useState(false);
  const [includeProtectedSyntax, setIncludeProtectedSyntax] = useState(false);
  const [answer, setAnswer] = useState<(PreviewAnswer & { request: PreviewRequest }) | null>(null);
  // Ticks the user changed. They belong to one search: a list refresh keeps them, another search drops them.
  const [ticks, setTicks] = useState<{ search: string; rows: Record<string, boolean> }>({ search: '', rows: {} });

  // The ticked rows as the dialog opened, null for all loaded rows. An AI run that ends clears the ticks of the list,
  // and the search must not spread to every row then.
  const [scopeIds, setScopeIds] = useState<Set<string> | null>(null);
  const scopeRows = useMemo(() => (scopeIds ? items.filter((item) => scopeIds.has(item.id)) : items), [items, scopeIds]);
  const search = JSON.stringify([findWhat, replaceWith, matchCase, regex, includeProtectedSyntax]);
  const request = useMemo<PreviewRequest | null>(
    () =>
      replaceModalOpen && findWhat
        ? [
            scopeRows.map(({ id, entryKey, currentSourceText, vietnameseText }) => ({ id, entryKey, currentSourceText, vietnameseText })),
            { findWhat, replaceWith, matchCase, regex, includeProtectedSyntax },
          ]
        : null,
    [findWhat, includeProtectedSyntax, matchCase, regex, replaceModalOpen, replaceWith, scopeRows]
  );

  useEffect(() => {
    if (!request) return;
    let worker: Worker | undefined;
    let timeout: number | undefined;
    const finish = (result: PreviewAnswer) => {
      window.clearTimeout(timeout);
      worker?.terminate();
      setAnswer({ ...result, request });
    };
    const pause = window.setTimeout(() => {
      worker = new Worker(new URL('../../lib/workspace-replace.worker.ts', import.meta.url));
      worker.onmessage = ({ data }: MessageEvent<PreviewAnswer>) =>
        finish(data.error ? { error: `Biểu thức chưa đúng (${data.error}). Muốn tìm đúng ký tự như { ( [ . * + ? $ thì thêm dấu \\ trước nó.` } : data);
      worker.onerror = () => finish({ error: 'Không xem trước được. Hãy tải lại trang rồi thử lại.' });
      timeout = window.setTimeout(() => finish({ error: 'Biểu thức này chạy quá lâu nên đã dừng. Hãy viết đơn giản hơn.' }), PREVIEW_TIMEOUT_MS);
      worker.postMessage(request);
    }, TYPING_PAUSE_MS);
    return () => {
      window.clearTimeout(pause);
      window.clearTimeout(timeout);
      worker?.terminate();
    };
  }, [request]);

  const preview = request ? (answer?.preview ?? null) : null;
  const isTicked = (row: ReplacePreviewRow) =>
    (ticks.search === search ? ticks.rows[row.id] : undefined) ?? row.newIssues.length === 0;
  const tickedIds = new Set(preview?.rows.filter(isTicked).map((row) => row.id));
  const setRowTicks = useCallback(
    (rowIds: string[], ticked: boolean) =>
      setTicks((current) => ({
        search,
        rows: { ...(current.search === search ? current.rows : {}), ...Object.fromEntries(rowIds.map((id) => [id, ticked])) },
      })),
    [search]
  );

  const openFindReplaceModal = useCallback(() => {
    if (listLoadingRef.current) return;
    setErrorMessage(null);
    setScopeIds(items.some((item) => selectedIdSet.has(item.id)) ? selectedIdSet : null);
    setReplaceModalOpen(true);
  }, [items, listLoadingRef, selectedIdSet, setErrorMessage]);

  const handleReplaceTicked = async () => {
    if (!preview || answer?.request !== request) return;
    const changes = preview.rows
      .filter((row) => tickedIds.has(row.id))
      .map(({ id, before, after }) => ({ id, previous: before, next: after }));
    const result = await saveReplacements(changes);
    if (result?.complete) setReplaceModalOpen(false);
    // The new text may match again ("boat" -> "a boat"), and a second try is for the rows that were left.
    else if (result) setRowTicks(result.savedIds, false);
  };

  return {
    replaceModalOpen,
    setReplaceModalOpen,
    openFindReplaceModal,
    replaceForm: {
      findWhat,
      setFindWhat,
      replaceWith,
      setReplaceWith,
      matchCase,
      setMatchCase,
      regex,
      setRegex,
      includeProtectedSyntax,
      setIncludeProtectedSyntax,
      scopeLabel: `${scopeRows.length} ${scopeIds ? 'dòng đã chọn' : 'dòng đã tải'}`,
      preview,
      previewError: request ? (answer?.error ?? null) : null,
      previewPending: request !== null && answer?.request !== request,
      tickedIds,
      setRowTicks,
      onReplace: () => void handleReplaceTicked(),
    },
  };
}
