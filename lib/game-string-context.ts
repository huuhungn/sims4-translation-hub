import type { GameStringUse } from '@/db/schema/gameStringContexts';

export interface GameStringContextInput {
  contexts: GameStringUse[];
  genderSlots: number[];
  genderLocales: string[];
}

/** Translations store keys as "0x" + upper-case hex; accept any case and missing zero padding. */
export function normalizeGameStringKey(raw: string): string | null {
  const match = /^(?:0x)?([0-9a-f]{1,8})$/i.exec(raw.trim());
  return match ? `0x${match[1].toUpperCase().padStart(8, '0')}` : null;
}

function describeUse(use: GameStringUse): string {
  if (use.kind === 'catalog') {
    return use.field === 'catalog_description' ? 'Build/Buy object description' : 'Build/Buy object name';
  }
  const owner = [use.class, use.name].filter(Boolean).join(' ');
  return `${use.field} of ${owner || 'tuning'} (${use.pack})`;
}

/** Prompt lines saying where the game shows this string, and whether Sim gender may change its wording. */
export function formatGameStringContext(context: GameStringContextInput | null, maxUses = 3): string[] {
  if (!context) return [];
  const lines: string[] = [];
  const uses = [...new Set(context.contexts.map(describeUse))];
  if (uses.length > 0) {
    const more = uses.length > maxUses ? ` (+${uses.length - maxUses} more)` : '';
    lines.push(`gameUsage: ${uses.slice(0, maxUses).join('; ')}${more}`);
  }
  if (context.genderSlots.length > 0) {
    const slots = context.genderSlots.map((slot) => `{M${slot}.…}{F${slot}.…}`).join(' ');
    const locales = [...new Set(context.genderLocales)].join(', ');
    lines.push(
      `genderHint: ${locales} split this string by the gender of Sim ${context.genderSlots.join(', ')}; ` +
        `use ${slots} branches only where the Vietnamese wording differs by gender.`
    );
  }
  return lines;
}
