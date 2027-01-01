const BEFORE_LEAVE_EVENT = 'hub:before-leave';

/** Asks the page before the palette or the sidebar leaves it; false when the page holds unsaved text and says so itself. */
export function mayLeavePage(): boolean {
  return window.dispatchEvent(new Event(BEFORE_LEAVE_EVENT, { cancelable: true }));
}

/** `blocks` runs when the hub, the browser tab or a reload is about to leave the page; true stops it. */
export function guardPageLeave(blocks: () => boolean): () => void {
  const onLeave = (event: Event) => {
    if (blocks()) event.preventDefault();
  };
  window.addEventListener(BEFORE_LEAVE_EVENT, onLeave);
  window.addEventListener('beforeunload', onLeave);
  return () => {
    window.removeEventListener(BEFORE_LEAVE_EVENT, onLeave);
    window.removeEventListener('beforeunload', onLeave);
  };
}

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
