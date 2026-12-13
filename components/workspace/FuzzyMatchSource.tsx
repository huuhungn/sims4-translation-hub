import { useMemo } from 'react';
import { fuzzyMatch } from '@/lib/fuzzy-match';
import { cn } from '@/lib/utils';

/** Memory source text with its word-level match against the current source; changed words are highlighted. */
export function FuzzyMatchSource({ source, candidate, className }: { source: string; candidate: string; className?: string }) {
  const result = useMemo(() => (source.trim() && candidate.trim() ? fuzzyMatch(source, candidate) : null), [source, candidate]);

  if (!result) return <div className={className}>{candidate}</div>;

  return (
    <div className={className}>
      <span
        title="Mức khớp từ với bản tiếng Anh hiện tại; từ được tô sáng là từ khác"
        className={cn(
          'mr-2 inline-block rounded-md px-1.5 py-0.5 align-[1px] text-[11px] font-semibold tabular-nums',
          result.percent === 100
            ? 'bg-emerald-500/15 text-emerald-700'
            : result.percent >= 75
              ? 'bg-amber-500/15 text-amber-700'
              : 'bg-muted text-muted-foreground'
        )}
      >
        Khớp {result.percent}%
      </span>
      {result.segments.map((segment, index) =>
        segment.changed ? (
          <mark key={index} className="rounded-[3px] bg-amber-400/30 px-px text-inherit">
            {segment.text}
          </mark>
        ) : (
          <span key={index}>{segment.text}</span>
        )
      )}
    </div>
  );
}
