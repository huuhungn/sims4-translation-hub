type Row = { id: string; status: string };

/** Pages looked at for one key press, so a filter without an unapproved row does not load thousands of pages. */
export const PAGE_JUMP_LIMIT = 20;

/** The row to open on a page that was just loaded. `seen` holds the rows of the pages before, which do not count again. */
export function pickJumpRow(
  rows: ReadonlyArray<Row>,
  seen: ReadonlySet<string>,
  direction: 1 | -1,
  unapprovedOnly: boolean
): string | null {
  const matches = (row: Row) => !seen.has(row.id) && (!unapprovedOnly || row.status !== 'approved');
  return (direction === 1 ? rows.find(matches) : rows.findLast(matches))?.id ?? null;
}

/**
 * Under a filter the rows approved here leave the page at the next load and rows of the next page slide into their
 * place. Going straight to the next page would skip those.
 */
export function shouldReloadBeforeNextPage(rows: ReadonlyArray<Row>, direction: 1 | -1, filtered: boolean): boolean {
  return filtered && direction === 1 && rows.some((row) => row.status === 'approved');
}
