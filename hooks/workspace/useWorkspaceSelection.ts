import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { mayLeavePage } from '@/lib/command-palette';

type SelectableItem = {
  id: string;
};

export function useWorkspaceSelection<T extends SelectableItem>(input: {
  items: T[];
  processingIds: string[];
  preserveMissingSelectedId?: boolean;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [lastSelectedIndex, setLastSelectedIndex] = useState(0);
  const processingIdSet = useMemo(() => new Set(input.processingIds), [input.processingIds]);
  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const itemsRef = useRef(input.items);
  const lastSelectedIndexRef = useRef(lastSelectedIndex);

  useEffect(() => {
    itemsRef.current = input.items;
  }, [input.items]);

  useEffect(() => {
    lastSelectedIndexRef.current = lastSelectedIndex;
  }, [lastSelectedIndex]);

  useEffect(() => {
    if (input.items.length === 0) {
      startTransition(() => {
        if (!input.preserveMissingSelectedId) {
          setSelectedId(null);
        }
        setSelectedIds([]);
        setLastSelectedIndex(0);
      });
      return;
    }

    if (
      selectedId === null ||
      (!input.preserveMissingSelectedId && !input.items.some((item) => item.id === selectedId))
    ) {
      const nextSelected = input.items[0]?.id ?? null;
      const nextSelectedIndex = nextSelected === null ? 0 : input.items.findIndex((item) => item.id === nextSelected);
      startTransition(() => {
        setSelectedId(nextSelected);
        setLastSelectedIndex(nextSelectedIndex >= 0 ? nextSelectedIndex : 0);
      });
    }
  }, [input.items, input.preserveMissingSelectedId, selectedId]);

  useEffect(() => {
    const itemIdSet = new Set(input.items.map((item) => item.id));
    startTransition(() => {
      setSelectedIds((current) => {
        const next = current.filter((id) => itemIdSet.has(id));
        return next.length === current.length ? current : next;
      });
    });
  }, [input.items]);

  const selectedPreview = useMemo(
    () => input.items.find((item) => item.id === selectedId) ?? null,
    [input.items, selectedId]
  );

  const selectedRows = useMemo(
    () => input.items.filter((item) => selectedIdSet.has(item.id)),
    [input.items, selectedIdSet]
  );

  /** Unticks the rows. The open row stays: a bulk action or a filter must not send the reviewer back to the first row. */
  const clearSelection = useCallback(() => {
    setSelectedIds([]);
    setLastSelectedIndex(0);
  }, []);

  const handleInteraction = useCallback(
    (
      event: React.MouseEvent<HTMLElement>,
      id: string,
      index: number,
      isCheckboxClick = false
    ) => {
      if ((event.target as HTMLElement).closest('.lucide-copy, .copy-trigger')) {
        return;
      }

      const isModifier = event.shiftKey || event.ctrlKey || event.metaKey;
      if (!isModifier && !isCheckboxClick) {
        // Another row loads its own text over an unsaved draft; the open row itself changes nothing.
        if (id !== selectedId && !mayLeavePage()) return;
        setSelectedId(id);
        setLastSelectedIndex(index);
        return;
      }

      event.preventDefault();
      if (processingIdSet.has(id)) {
        return;
      }

      setSelectedIds((current) => {
        const next = new Set(current);

        if (event.shiftKey) {
          const safeLastIndex =
            lastSelectedIndexRef.current >= 0 && lastSelectedIndexRef.current < itemsRef.current.length
              ? lastSelectedIndexRef.current
              : index;
          const start = Math.min(safeLastIndex, index);
          const end = Math.max(safeLastIndex, index);

          for (let cursor = start; cursor <= end; cursor += 1) {
            const row = itemsRef.current[cursor];
            if (!row || processingIdSet.has(row.id)) continue;
            next.add(row.id);
          }
        } else if (next.has(id)) {
          next.delete(id);
        } else {
          next.add(id);
        }

        return [...next];
      });
    },
    [processingIdSet, selectedId]
  );

  const handleCheckboxInteraction = useCallback(
    (id: string, index: number) => {
      const syntheticEvent = {
        preventDefault() {},
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
        target: document.body as EventTarget & HTMLElement,
      } as unknown as React.MouseEvent<HTMLElement>;

      handleInteraction(syntheticEvent, id, index, true);
    },
    [handleInteraction]
  );

  return {
    selectedId,
    setSelectedId,
    selectedIds,
    setSelectedIds,
    selectedIdSet,
    selectedRows,
    selectedPreview,
    clearSelection,
    handleInteraction,
    handleCheckboxInteraction,
  };
}
