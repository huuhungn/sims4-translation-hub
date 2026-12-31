/** Sent on `window` before the palette leaves the page; a page with unsaved text cancels it. */
export const BEFORE_PALETTE_OPEN_EVENT = 'hub:before-palette-open';

/** Lower case without Vietnamese marks, so "thuat ngu" finds "Bảng thuật ngữ". */
export function foldText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .trim();
}

/** Every typed word must occur in the name, in any order. */
export function matchesQuery(name: string, query: string): boolean {
  const folded = foldText(name);
  return foldText(query).split(/\s+/).every((word) => folded.includes(word));
}

/** The next highlighted row; it wraps at both ends. */
export function moveHighlight(current: number, step: 1 | -1, count: number): number {
  return count === 0 ? 0 : (current + step + count) % count;
}
