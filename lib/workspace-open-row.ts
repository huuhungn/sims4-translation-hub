type Row = { id: string; sourceId: string | null };

/**
 * The row to open when `selectedId` is not in the list any more. `previousRows` is the last list that had it.
 * A row changes its id when it gets its first translation (`source:` becomes `target:`), so the dictionary source is
 * tried first. Otherwise the reviewer keeps the place in the list: the next row still there, else the one above.
 */
export function findRowToOpen(rows: Row[], selectedId: string | null, previousRows: Row[]): string | null {
  const index = previousRows.findIndex((row) => row.id === selectedId);
  if (index >= 0) {
    const { sourceId } = previousRows[index];
    const renamed = sourceId === null ? undefined : rows.find((row) => row.sourceId === sourceId);
    if (renamed) return renamed.id;

    const ids = new Set(rows.map((row) => row.id));
    const nearest =
      previousRows.slice(index + 1).find((row) => ids.has(row.id)) ??
      previousRows.slice(0, index).findLast((row) => ids.has(row.id));
    if (nearest) return nearest.id;
  }
  return rows[0]?.id ?? null;
}
