// Word-level diff of an old and a new English source string, for showing what changed after review.

export type DiffPart = { kind: 'same' | 'removed' | 'added'; text: string };

// Above this many tokens per side the LCS table gets large; show a whole-text replace instead.
const MAX_TOKENS = 600;

function tokenize(text: string): string[] {
  return text.match(/\s+|[^\s]+/g) ?? [];
}

function pushPart(parts: DiffPart[], kind: DiffPart['kind'], text: string) {
  const last = parts.at(-1);
  if (last && last.kind === kind) last.text += text;
  else parts.push({ kind, text });
}

/** One removed and one added run per changed passage, instead of word by word: a rewritten phrase stays readable. */
export function groupChanges(parts: DiffPart[]): DiffPart[] {
  const out: DiffPart[] = [];
  let removed = '';
  let added = '';
  let gap = '';
  const flush = () => {
    if (removed) out.push({ kind: 'removed', text: removed });
    if (added) out.push({ kind: 'added', text: added });
    if (gap) out.push({ kind: 'same', text: gap });
    removed = added = gap = '';
  };
  for (const part of parts) {
    if (part.kind === 'same') {
      // Only the space between two changed words: part of both runs if another change follows.
      if (!part.text.trim() && (removed || added)) gap += part.text;
      else {
        flush();
        out.push({ ...part });
      }
      continue;
    }
    if (removed) removed += gap;
    if (added) added += gap;
    gap = '';
    if (part.kind === 'removed') removed += part.text;
    else added += part.text;
  }
  flush();
  return out;
}

export function diffWords(previous: string, current: string): DiffPart[] {
  if (previous === current) return previous ? [{ kind: 'same', text: previous }] : [];
  const a = tokenize(previous);
  const b = tokenize(current);
  if (a.length > MAX_TOKENS || b.length > MAX_TOKENS) {
    return [
      ...(previous ? [{ kind: 'removed' as const, text: previous }] : []),
      ...(current ? [{ kind: 'added' as const, text: current }] : []),
    ];
  }

  // lcs[i][j] = length of the longest common subsequence of a[i..] and b[j..].
  const lcs = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }

  const parts: DiffPart[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      pushPart(parts, 'same', a[i]);
      i += 1;
      j += 1;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      pushPart(parts, 'removed', a[i]);
      i += 1;
    } else {
      pushPart(parts, 'added', b[j]);
      j += 1;
    }
  }
  while (i < a.length) pushPart(parts, 'removed', a[i++]);
  while (j < b.length) pushPart(parts, 'added', b[j++]);
  return parts;
}
