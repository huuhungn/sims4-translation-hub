'use client';

import { useEffect, useState } from 'react';
import type { GameStringUse } from '@/db/schema/gameStringContexts';
import { GamePreview } from '@/components/workspace/GamePreview';
import type { GameStringContextInput } from '@/lib/game-string-context';

function describeUse(use: GameStringUse): { what: string; name: string } {
  if (use.kind !== 'catalog') return { what: [use.class, use.field].filter(Boolean).join(' · '), name: use.name };
  if (use.field === 'catalog_name') return { what: 'Tên vật phẩm Xây/Mua', name: '' };
  if (use.field === 'catalog_description') return { what: 'Mô tả vật phẩm Xây/Mua', name: '' };
  return { what: `Danh mục · ${use.class}`, name: '' };
}

/** Where the game shows a string, and whether other languages split it by the gender of a Sim. */
export function GameUsageDetails({ usage }: { usage: GameStringContextInput }) {
  // Some tables name neither the class nor the object; such a line would say nothing.
  const uses = usage.contexts.filter((use) => use.kind === 'catalog' || use.class || use.name);
  if (uses.length === 0 && usage.genderSlots.length === 0) return null;

  return (
    <section aria-label="Dùng trong game" className="rounded-2xl border border-border bg-card/90 px-4 py-3 text-sm">
      <h3 className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Dùng trong game</h3>
      {uses.length > 0 ? (
        <ul className="mt-2 space-y-1">
          {uses.map((use, index) => {
            const { what, name } = describeUse(use);
            return (
              <li key={index} className="break-words text-foreground">
                <span className="font-semibold">{what}</span>
                {name ? <span className="ml-2 break-all font-mono text-xs">{name}</span> : null}
                <span className="ml-2 text-xs text-muted-foreground">{use.pack}</span>
              </li>
            );
          })}
        </ul>
      ) : null}
      {usage.genderSlots.length > 0 ? (
        <p className="mt-2 text-foreground">
          {new Set(usage.genderLocales).size} ngôn ngữ khác viết câu này theo giới tính của{' '}
          {usage.genderSlots.map((slot) => `Sim {${slot}}`).join(', ')}.
        </p>
      ) : null}
    </section>
  );
}

export function GameUsage({ stringKey, text }: { stringKey: string; text: string }) {
  const [loaded, setLoaded] = useState<{ key: string; usage: GameStringContextInput | null } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    // Extra information only, so a failed request shows nothing instead of an error.
    fetch(`/api/workspace/game-usage?key=${encodeURIComponent(stringKey)}`, { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((payload) => setLoaded({ key: stringKey, usage: payload?.data ?? null }))
      .catch(() => {});
    return () => controller.abort();
  }, [stringKey]);

  if (loaded?.key !== stringKey || !loaded.usage) return null;
  return (
    <>
      <GamePreview key={stringKey} stringKey={stringKey} uses={loaded.usage.contexts} text={text} />
      <GameUsageDetails usage={loaded.usage} />
    </>
  );
}
