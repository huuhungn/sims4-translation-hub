import { diffWords, groupChanges } from '@/components/workspace/source-diff';

/** The stored text writes a line break as the two characters the game uses. */
export const gameLines = (text: string) => text.replace(/\\n/g, '\n');

/** The new text with the words that left and the words that came. */
export function DiffText({ before, after }: { before: string; after: string }) {
  return groupChanges(diffWords(gameLines(before), gameLines(after))).map((part, index) =>
    part.kind === 'removed' ? (
      <del key={index} className="rounded bg-rose-500/15 px-0.5 text-rose-700 decoration-rose-500/60">{part.text}</del>
    ) : part.kind === 'added' ? (
      <ins key={index} className="rounded bg-emerald-500/15 px-0.5 text-emerald-800 no-underline">{part.text}</ins>
    ) : (
      <span key={index}>{part.text}</span>
    )
  );
}
