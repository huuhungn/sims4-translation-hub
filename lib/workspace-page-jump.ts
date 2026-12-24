type Row = { id: string; sourceId: string | null; status: string };

/** Pages looked at for one key press, so a list without an unapproved row does not load thousands of pages. */
export const PAGE_JUMP_LIMIT = 20;

export type PageJump = {
  direction: 1 | -1;
  /** False after "approve and advance", which opens the next row whatever its status. */
  unapprovedOnly: boolean;
  /** The page being loaded. */
  page: number;
  pagesLeft: number;
  /** Rows of the page the jump started from; they do not count again when that page is reloaded. */
  seen: ReadonlySet<string>;
};

// The row id changes with the first translation, the source id does not.
export const pageJumpRowKey = (row: Row) => row.sourceId ?? row.id;

/**
 * The first page to load. Under a filter the rows approved here leave this page at the next load and rows of the next
 * page slide into their place, so this page is loaded again first.
 */
export function getFirstJumpPage(input: {
  rows: ReadonlyArray<Row>;
  page: number;
  direction: 1 | -1;
  unapprovedOnly: boolean;
  filtered: boolean;
}): number {
  const { rows, page, direction, unapprovedOnly, filtered } = input;
  if (direction === -1) return page - 1;
  const approvedHere = !unapprovedOnly || rows.some((row) => row.status === 'approved');
  return filtered && approvedHere ? page : page + 1;
}

/** What to do with the page that was just loaded: open a row of it, load another page, or stop. */
export function getPageJumpStep(
  jump: PageJump,
  loaded: { rows: ReadonlyArray<Row>; page: number; totalPages: number }
): { open: string } | { page: number } | { stop: 'end' | 'limit' } {
  // The list got shorter and the server gave the last page instead: nothing is left after the open row.
  if (loaded.page !== jump.page) return { stop: 'end' };

  const matches = (row: Row) =>
    !jump.seen.has(pageJumpRowKey(row)) && (!jump.unapprovedOnly || row.status !== 'approved');
  const row = jump.direction === 1 ? loaded.rows.find(matches) : loaded.rows.findLast(matches);
  if (row) return { open: row.id };

  const page = loaded.page + jump.direction;
  if (page < 1 || page > loaded.totalPages) return { stop: 'end' };
  return jump.pagesLeft > 1 ? { page } : { stop: 'limit' };
}
