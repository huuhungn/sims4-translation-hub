export type WorkspaceProtectedRangeKind = 'placeholder' | 'tag' | 'sims_literal' | 'url' | 'line_break';

export type WorkspaceTextRange = {
  start: number;
  end: number;
};

export type WorkspaceProtectedRange = WorkspaceTextRange & {
  kind: WorkspaceProtectedRangeKind;
};

export type WorkspaceReplaceResult = {
  text: string;
  replacementCount: number;
  skippedProtectedCount: number;
};

const WORKSPACE_PROTECTED_PATTERN =
  /(\\n(?:\\n)*|(?:\r\n|\n|\r)+|\{[^}]+\}|<\/?[A-Za-z][^>]*>|(?:\u00A7|\u00C2\u00A7)[\w.,+\-]+|https?:\/\/[^\s<>"']+)/g;

function escapeWorkspaceRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getProtectedRangeKind(value: string): WorkspaceProtectedRangeKind {
  if (/^(?:\\n)+$/.test(value) || /^(?:\r\n|\n|\r)+$/.test(value)) return 'line_break';
  if (value.startsWith('{')) return 'placeholder';
  if (value.startsWith('<')) return 'tag';
  if (/^https?:\/\//i.test(value)) return 'url';
  return 'sims_literal';
}

export function findWorkspaceProtectedRanges(text: string): WorkspaceProtectedRange[] {
  const ranges: WorkspaceProtectedRange[] = [];
  for (const match of text.matchAll(WORKSPACE_PROTECTED_PATTERN)) {
    const value = match[0];
    const start = match.index ?? 0;
    ranges.push({
      start,
      end: start + value.length,
      kind: getProtectedRangeKind(value),
    });
  }
  return ranges;
}

function workspaceRangesOverlap(start: number, end: number, ranges: WorkspaceTextRange[]): boolean {
  return ranges.some((range) => start < range.end && end > range.start);
}

function isTermBoundary(value: string | undefined): boolean {
  return value === undefined || !/[\p{L}\p{N}_]/u.test(value);
}

export function findWorkspaceTermRanges(
  text: string,
  term: string,
  blockedRanges: WorkspaceTextRange[] = []
): WorkspaceTextRange[] {
  const normalizedTerm = term.trim();
  if (!normalizedTerm) return [];

  const ranges: WorkspaceTextRange[] = [];
  const expression = new RegExp(escapeWorkspaceRegExp(normalizedTerm), 'giu');
  const needsBoundary = /[\p{L}\p{N}]/u.test(normalizedTerm);

  for (const match of text.matchAll(expression)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (workspaceRangesOverlap(start, end, blockedRanges)) continue;
    if (needsBoundary && (!isTermBoundary(text[start - 1]) || !isTermBoundary(text[end]))) continue;
    ranges.push({ start, end });
  }

  return ranges;
}

// No plain character at either end: "[\w-x]" has to stay an error, not become a range.
const WORD_CHARACTERS = '\\p{L}_\\p{M}\\p{N}';

/** JavaScript's \w and \b know only a-z, so "\bc\b" would match inside a Vietnamese word. Here they know every letter. */
function widenWordClasses(pattern: string): string {
  const word = `[${WORD_CHARACTERS}]`;
  let inClass = false;
  return pattern.replace(/\\[\s\S]|[[\]]/g, (token) => {
    if (token === '[') inClass = true;
    if (token === ']') inClass = false;
    if (token === '\\w') return inClass ? WORD_CHARACTERS : word;
    if (token === '\\W') {
      if (inClass) throw new SyntaxError('\\W inside [ ]');
      return `[^${WORD_CHARACTERS}]`;
    }
    if (token === '\\b' && !inClass) return `(?:(?<=${word})(?!${word})|(?<!${word})(?=${word}))`;
    if (token === '\\B' && !inClass) return `(?:(?<=${word})(?=${word})|(?<!${word})(?!${word}))`;
    return token;
  });
}

/** $1, $<name>, $& and $$ of a replacement, read as String.replace reads them. */
function expandReplacement(template: string, match: RegExpMatchArray): string {
  return template.replace(/\$(?:([$&])|(\d{1,2})|<([^>]*)>)/g, (token, sign?: string, digits?: string, name?: string) => {
    if (sign) return sign === '$' ? '$' : match[0];
    if (name !== undefined) return match.groups ? (match.groups[name] ?? '') : token;
    const isGroup = (value: string) => Number(value) > 0 && Number(value) < match.length;
    // "$12" with fewer than twelve groups is "$1" and then "2".
    const group = [digits!, digits![0]].find(isGroup);
    return group === undefined ? token : (match[Number(group)] ?? '') + digits!.slice(group.length);
  });
}

/** Throws a SyntaxError for a `regex` search that is no valid pattern. */
export function replaceWorkspaceText(input: {
  text: string;
  findWhat: string;
  replaceWith: string;
  matchCase?: boolean;
  includeProtectedSyntax?: boolean;
  regex?: boolean;
}): WorkspaceReplaceResult {
  const needle = input.findWhat;
  if (!needle) {
    return {
      text: input.text,
      replacementCount: 0,
      skippedProtectedCount: 0,
    };
  }

  const flags = input.matchCase ? 'g' : 'gi';
  const expression = input.regex
    ? new RegExp(widenWordClasses(needle), `${flags}u`)
    : new RegExp(escapeWorkspaceRegExp(needle), flags);
  const protectedRanges = input.includeProtectedSyntax ? [] : findWorkspaceProtectedRanges(input.text);
  let cursor = 0;
  let replacementCount = 0;
  let skippedProtectedCount = 0;
  let nextText = '';

  for (const match of input.text.matchAll(expression)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (workspaceRangesOverlap(start, end, protectedRanges)) {
      skippedProtectedCount += 1;
      continue;
    }

    nextText += input.text.slice(cursor, start);
    nextText += input.regex ? expandReplacement(input.replaceWith, match) : input.replaceWith;
    cursor = end;
    replacementCount += 1;
  }

  if (replacementCount === 0) {
    return {
      text: input.text,
      replacementCount,
      skippedProtectedCount,
    };
  }

  nextText += input.text.slice(cursor);
  return {
    text: nextText,
    replacementCount,
    skippedProtectedCount,
  };
}
