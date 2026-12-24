import { splitSearchHits } from '@/lib/search-hits';

export function SearchHits({ text, search }: { text: string; search: string }) {
  return splitSearchHits(text, search).map((part, index) =>
    part.hit ? (
      <mark key={index} className="rounded-[3px] bg-amber-400/30 px-px text-inherit">
        {part.text}
      </mark>
    ) : (
      part.text
    )
  );
}
