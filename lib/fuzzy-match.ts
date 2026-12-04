export type FuzzyMatchSegment = { text: string; changed: boolean };
export type FuzzyMatchResult = { percent: number; segments: FuzzyMatchSegment[] };

// Placeholders and tags count as one token; punctuation marks count on their own.
const TOKEN = /\{[^{}]*\}|<[^<>]*>|[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*|[^\s\p{L}\p{N}]/gu;
const MAX_CELLS = 2_000_000;

/**
 * CAT-style fuzzy match: word-level edit distance between the current source and a
 * translation-memory source, as a percentage, plus the memory text split into
 * unchanged and changed segments. Returns null for texts too long to compare.
 */
export function fuzzyMatch(source: string, candidate: string): FuzzyMatchResult | null {
  const a = [...source.matchAll(TOKEN)].map((match) => match[0].toLowerCase());
  const tokens = [...candidate.matchAll(TOKEN)];
  const b = tokens.map((match) => match[0].toLowerCase());
  if ((a.length + 1) * (b.length + 1) > MAX_CELLS) return null;

  const dp = Array.from({ length: a.length + 1 }, (_, i) => {
    const row = new Array<number>(b.length + 1).fill(0);
    row[0] = i;
    return row;
  });
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }

  const longest = Math.max(a.length, b.length);
  const percent = longest === 0 ? 100 : Math.round(100 * (1 - dp[a.length][b.length] / longest));

  // Walk back through the table to find which candidate tokens were kept as is.
  const kept = new Array<boolean>(b.length).fill(false);
  let i = a.length;
  let j = b.length;
  while (i > 0 && j > 0) {
    if (a[i - 1] === b[j - 1] && dp[i][j] === dp[i - 1][j - 1]) {
      kept[j - 1] = true;
      i--;
      j--;
    } else if (dp[i][j] === dp[i - 1][j - 1] + 1) {
      i--;
      j--;
    } else if (dp[i][j] === dp[i][j - 1] + 1) {
      j--;
    } else {
      i--;
    }
  }

  const segments: FuzzyMatchSegment[] = [];
  const push = (text: string, changed: boolean) => {
    if (!text) return;
    const last = segments[segments.length - 1];
    if (last && last.changed === changed) last.text += text;
    else segments.push({ text, changed });
  };
  let position = 0;
  tokens.forEach((token, index) => {
    const start = token.index ?? 0;
    // Whitespace is highlighted only between two changed tokens.
    push(candidate.slice(position, start), index > 0 && !kept[index - 1] && !kept[index]);
    push(token[0], !kept[index]);
    position = start + token[0].length;
  });
  push(candidate.slice(position), false);

  return { percent, segments };
}
