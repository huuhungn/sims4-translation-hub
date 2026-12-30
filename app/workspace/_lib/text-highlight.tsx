import type React from 'react';
import { cn } from '@/lib/utils';
import {
  findSourceTermRanges,
  findTargetTermRanges,
  sourceHasTerm,
  type GlossaryMatchRule,
} from '@/lib/glossary-matching';
import { findWorkspaceProtectedRanges, type WorkspaceTextRange } from '@/lib/workspace-text-utils';

export type SourceGlossaryMatch = {
  id?: number;
  englishTerm: string;
  vietnameseTerm: string;
  rulesContext: string | null;
  isLocked?: boolean;
} & GlossaryMatchRule;

export type GlossaryListResponse = {
  success: boolean;
  data?: SourceGlossaryMatch[];
  error?: { message?: string };
};

type HighlightRange = {
  start: number;
  end: number;
  kind: 'placeholder' | 'tag' | 'sims_literal' | 'url' | 'line_break' | 'glossary';
  title?: string;
  insertText: string;
  displayText?: string;
  ariaLabel: string;
};

type HighlightGlossarySide = 'source' | 'target';

function formatLineBreakChip(value: string): string {
  if (/^(?:\\n)+$/.test(value)) return value;
  const newlineCount = value.match(/\r\n|\n|\r/g)?.length ?? 1;
  return '\\n'.repeat(newlineCount);
}

function buildSourceHighlightRanges(
  text: string,
  glossaryMatches: SourceGlossaryMatch[] = [],
  glossarySide: HighlightGlossarySide = 'source'
): HighlightRange[] {
  const ranges: HighlightRange[] = findWorkspaceProtectedRanges(text).map((range) => {
    const value = text.slice(range.start, range.end);
    return {
      ...range,
      insertText: value,
      displayText: range.kind === 'line_break' ? formatLineBreakChip(value) : undefined,
      ariaLabel:
        range.kind === 'line_break'
          ? `Chèn xuống dòng ${formatLineBreakChip(value)}`
          : `Chèn cú pháp được bảo vệ ${value}`,
    };
  });

  const blockedRanges: WorkspaceTextRange[] = [...ranges];
  const getGlossaryDisplayTerm = (match: SourceGlossaryMatch) =>
    glossarySide === 'target' ? match.vietnameseTerm : match.englishTerm;
  const sortedGlossaryMatches = [...glossaryMatches].sort((left, right) => {
    return getGlossaryDisplayTerm(right).length - getGlossaryDisplayTerm(left).length;
  });
  for (const match of sortedGlossaryMatches) {
    const term = getGlossaryDisplayTerm(match).trim();
    if (term.length < 2) continue;

    // Highlights follow the entry's matching rules: source variants, exclusions and case, or accepted target variants.
    const termRanges =
      glossarySide === 'source'
        ? findSourceTermRanges(text, term, match, blockedRanges)
        : findTargetTermRanges(
            text,
            term,
            match.acceptVariants?.filter((variant) => variant.trim().length >= 2),
            blockedRanges
          );
    for (const termRange of termRanges) {
      ranges.push({
        ...termRange,
        kind: 'glossary',
        title: `${match.englishTerm} -> ${match.vietnameseTerm}${match.rulesContext ? ` | ${match.rulesContext}` : ''}`,
        insertText: match.vietnameseTerm,
        ariaLabel:
          glossarySide === 'target'
            ? `Chèn bản dịch thuật ngữ ${match.vietnameseTerm}`
            : `Chèn thuật ngữ ${match.englishTerm} thành ${match.vietnameseTerm}`,
      });
      blockedRanges.push(termRange);
    }
  }

  return ranges.sort((a, b) => a.start - b.start || a.end - b.end);
}

export function getMatchedGlossaryEntriesForText(
  text: string,
  glossaryMatches: SourceGlossaryMatch[] = []
): SourceGlossaryMatch[] {
  if (!text.trim() || glossaryMatches.length === 0) return [];
  // Same rules as the server matcher (variants, exclusions, case), with protected syntax masked out.
  let maskedText = text;
  for (const range of findWorkspaceProtectedRanges(text)) {
    maskedText = maskedText.slice(0, range.start) + ' '.repeat(range.end - range.start) + maskedText.slice(range.end);
  }
  return glossaryMatches.filter((entry) => {
    const term = entry.englishTerm?.trim();
    if (!term || term.length <= 1) return false;
    return sourceHasTerm(term, maskedText, entry);
  });
}

function getSourceHighlightClassName(kind: HighlightRange['kind']): string {
  if (kind === 'placeholder') {
    return 'border-blue-300 bg-blue-50 text-blue-800';
  }
  if (kind === 'tag') {
    return 'border-violet-300 bg-violet-50 text-violet-800';
  }
  if (kind === 'sims_literal' || kind === 'url') {
    return 'border-amber-300 bg-amber-50 text-amber-900';
  }
  if (kind === 'line_break') {
    return 'border-sky-300 bg-sky-50 text-sky-900';
  }
  return 'border-emerald-300 bg-emerald-50 text-emerald-900 underline decoration-emerald-500/45 underline-offset-2';
}

export function renderSourceText(
  text: string,
  glossaryMatches: SourceGlossaryMatch[] = [],
  onInsert?: (value: string) => void,
  options: { glossarySide?: HighlightGlossarySide; keyPrefix?: string } = {}
) {
  const ranges = buildSourceHighlightRanges(text, glossaryMatches, options.glossarySide ?? 'source');
  if (ranges.length === 0) return text;

  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  const keyPrefix = options.keyPrefix ?? 'source';

  ranges.forEach((range, index) => {
    if (range.start > cursor) {
      nodes.push(<span key={`${keyPrefix}-text-${index}-${cursor}`}>{text.slice(cursor, range.start)}</span>);
    }

    const highlightedText = range.displayText ?? text.slice(range.start, range.end);
    const className = cn(
      'inline-flex rounded-md border px-1.5 py-0.5 align-baseline font-mono text-[0.92em] font-semibold leading-snug',
      onInsert ? 'cursor-copy transition hover:border-blue-400/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring' : '',
      getSourceHighlightClassName(range.kind)
    );
    nodes.push(
      onInsert ? (
        <button
          key={`${keyPrefix}-highlight-${index}-${range.start}`}
          type="button"
          title={range.title ?? range.ariaLabel}
          aria-label={range.ariaLabel}
          className={className}
          onClick={() => onInsert(range.insertText)}
        >
          {highlightedText}
        </button>
      ) : (
        <span
          key={`${keyPrefix}-highlight-${index}-${range.start}`}
          title={range.title}
          className={className}
        >
          {highlightedText}
        </span>
      )
    );
    cursor = range.end;
  });

  if (cursor < text.length) {
    nodes.push(<span key={`${keyPrefix}-text-tail-${cursor}`}>{text.slice(cursor)}</span>);
  }

  return nodes;
}
