import type { WorkspaceTextChange } from '@/app/workspace/_lib/types';
import { saveRowText } from '@/app/workspace/_lib/workspace-api';

const PARALLEL_SAVES = 4;

/**
 * Saves each change over the text it was made on. A row that holds another text by now is a conflict and stays as it is.
 * Any other failure stops the rest, which comes back in `left`.
 */
export async function saveTextChanges(
  changes: WorkspaceTextChange[],
  onProgress: (saved: number) => void,
  saveRow: typeof saveRowText = saveRowText
) {
  const saved: WorkspaceTextChange[] = [];
  const left: WorkspaceTextChange[] = [];
  let conflicts = 0;
  let error: string | null = null;
  const waiting = [...changes];

  const work = async () => {
    while (error === null && waiting.length > 0) {
      const change = waiting.shift()!;
      try {
        const stored = await saveRow(change.id, change);
        if (stored === null) conflicts += 1;
        else saved.push({ ...change, next: stored });
        onProgress(saved.length);
      } catch (caught) {
        left.push(change);
        error ??= caught instanceof Error ? caught.message : String(caught);
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_SAVES }, work));
  return { saved, conflicts, left: [...left, ...waiting], error: error as string | null };
}
