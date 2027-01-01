import type { WorkspaceListItem } from '@/contracts/workspace';
import { LINT_CODE_LABELS, lintTranslation, type TranslationLintIssue } from '@/lib/translation-lint';
import { normalizeWorkspaceVietnameseTextForSave } from '@/lib/workspace-save-text';
import { replaceWorkspaceText } from '@/lib/workspace-text-utils';

export type ReplaceOptions = Omit<Parameters<typeof replaceWorkspaceText>[0], 'text'>;

export type ReplacePreviewRow = {
  id: string;
  label: string;
  before: string;
  /** The text as the server will store it. */
  after: string;
  /** Names of the lint findings the new text has and the old text had not. */
  newIssues: string[];
};

export type ReplacePreview = {
  rows: ReplacePreviewRow[];
  matches: number;
  /** Rows the replacement would leave empty; the hub never stores those. */
  blankRows: number;
  skippedProtected: number;
};

// The message names the tag or word, so a second fault of the same kind counts as new.
const issueKey = ({ code, message }: TranslationLintIssue) => `${code}\n${message}`;

/** What a find and replace would change, row by row. Throws a SyntaxError for an invalid pattern. */
export function previewReplace(
  items: Pick<WorkspaceListItem, 'id' | 'entryKey' | 'currentSourceText' | 'vietnameseText'>[],
  options: ReplaceOptions
): ReplacePreview {
  const preview: ReplacePreview = { rows: [], matches: 0, blankRows: 0, skippedProtected: 0 };
  for (const { id, entryKey, currentSourceText: source, vietnameseText: before } of items) {
    // A row without a translation has nothing to replace, though a pattern like ^ matches it.
    if (!before.trim()) continue;
    const result = replaceWorkspaceText({ ...options, text: before });
    preview.skippedProtected += result.skippedProtectedCount;
    if (result.text === before) continue;
    const after = normalizeWorkspaceVietnameseTextForSave(result.text, source);
    if (after === before) continue;
    if (!after.trim()) {
      preview.blankRows += 1;
      continue;
    }
    const known = new Set(lintTranslation(source, before).map(issueKey));
    const newIssues = lintTranslation(source, after).filter((issue) => !known.has(issueKey(issue)));
    preview.matches += result.replacementCount;
    preview.rows.push({ id, label: entryKey, before, after, newIssues: [...new Set(newIssues.map(({ code }) => LINT_CODE_LABELS[code]))] });
  }
  return preview;
}
