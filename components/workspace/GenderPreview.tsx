import { previewGenders } from '@/lib/gender-preview';

/** The draft as a male and as a female Sim sees it, for a draft with {M0.…}{F0.…} branches. */
export function GenderPreview({ text }: { text: string }) {
  const preview = previewGenders(text);
  if (!preview) return null;

  return (
    <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
      {([
        ['Sim nam', preview.male],
        ['Sim nữ', preview.female],
      ] as const).map(([label, value]) => (
        <div key={label} className="rounded-xl border border-border bg-card px-3 py-2">
          <dt className="text-xs font-bold text-muted-foreground">{label}</dt>
          <dd className="mt-1 whitespace-pre-wrap break-words text-foreground">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
