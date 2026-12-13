// When a control that holds keyboard focus is about to leave the page, move focus to the first target still on the
// page, so a keyboard user does not end up on <body> and have to tab from the top again.
type Focusable = { isConnected: boolean; focus: (options?: FocusOptions) => void };

export function handOffFocus(
  leaving: unknown,
  targets: ReadonlyArray<Focusable | null | undefined>,
  activeElement: unknown = typeof document === 'undefined' ? null : document.activeElement
): boolean {
  if (!leaving || activeElement !== leaving) return false;
  const target = targets.find((candidate): candidate is Focusable => Boolean(candidate?.isConnected));
  if (!target) return false;
  target.focus({ preventScroll: true });
  return true;
}
