import { renderSourceText, type SourceGlossaryMatch } from './text-highlight';

type DiffPart = {
  kind: 'same' | 'added' | 'removed';
  text: string;
};

function tokenizeForDiff(text: string): string[] {
  return text.match(/\s+|[^\s]+/g) ?? [];
}

function mergeDiffParts(parts: DiffPart[]): DiffPart[] {
  const merged: DiffPart[] = [];
  for (const part of parts) {
    const previous = merged.at(-1);
    if (previous?.kind === part.kind) {
      previous.text += part.text;
    } else {
      merged.push({ ...part });
    }
  }
  return merged;
}

export function buildTextDiff(previous: string, current: string): { previous: DiffPart[]; current: DiffPart[] } {
  if (previous === current) {
    return {
      previous: [{ kind: 'same', text: previous }],
      current: [{ kind: 'same', text: current }],
    };
  }

  const previousTokens = tokenizeForDiff(previous);
  const currentTokens = tokenizeForDiff(current);
  if (previousTokens.length * currentTokens.length > 40000) {
    return {
      previous: [{ kind: 'removed', text: previous }],
      current: [{ kind: 'added', text: current }],
    };
  }

  const dp = Array.from({ length: previousTokens.length + 1 }, () =>
    Array<number>(currentTokens.length + 1).fill(0)
  );

  for (let i = previousTokens.length - 1; i >= 0; i -= 1) {
    for (let j = currentTokens.length - 1; j >= 0; j -= 1) {
      dp[i][j] =
        previousTokens[i] === currentTokens[j]
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const previousParts: DiffPart[] = [];
  const currentParts: DiffPart[] = [];
  let i = 0;
  let j = 0;

  while (i < previousTokens.length && j < currentTokens.length) {
    if (previousTokens[i] === currentTokens[j]) {
      previousParts.push({ kind: 'same', text: previousTokens[i] });
      currentParts.push({ kind: 'same', text: currentTokens[j] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      previousParts.push({ kind: 'removed', text: previousTokens[i] });
      i += 1;
    } else {
      currentParts.push({ kind: 'added', text: currentTokens[j] });
      j += 1;
    }
  }

  while (i < previousTokens.length) {
    previousParts.push({ kind: 'removed', text: previousTokens[i] });
    i += 1;
  }
  while (j < currentTokens.length) {
    currentParts.push({ kind: 'added', text: currentTokens[j] });
    j += 1;
  }

  return {
    previous: mergeDiffParts(previousParts),
    current: mergeDiffParts(currentParts),
  };
}

export function renderDiffText(
  parts: DiffPart[],
  glossaryMatches: SourceGlossaryMatch[] = [],
  onInsert?: (value: string) => void
) {
  return parts.map((part, index) => {
    if (part.kind === 'removed') {
      return (
        <span key={`diff-removed-${index}`} className="rounded-md bg-rose-100 px-1 text-rose-900 line-through decoration-rose-500/70">
          {renderSourceText(part.text, glossaryMatches, onInsert)}
        </span>
      );
    }
    if (part.kind === 'added') {
      return (
        <span key={`diff-added-${index}`} className="rounded-md bg-emerald-100 px-1 text-emerald-950">
          {renderSourceText(part.text, glossaryMatches, onInsert)}
        </span>
      );
    }
    return <span key={`diff-same-${index}`}>{renderSourceText(part.text, glossaryMatches, onInsert)}</span>;
  });
}
