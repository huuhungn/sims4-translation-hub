import type { GameStringUse } from '@/db/schema/gameStringContexts';

export interface GameStringContextInput {
  contexts: GameStringUse[];
  genderSlots: number[];
  genderLocales: string[];
}

/** Only a handful of objects hold more strings; those lists stop here. */
export const GAME_OBJECT_STRING_LIMIT = 250;

/** A string of a game object with its current translation. */
export type GameObjectString = {
  translationId: number;
  stringKey: string;
  field: string;
  englishText: string;
  vietnameseText: string;
};

/** Translations store keys as "0x" + upper-case hex; accept any case and missing zero padding. */
export function normalizeGameStringKey(raw: string): string | null {
  const match = /^(?:0x)?([0-9a-f]{1,8})$/i.exec(raw.trim());
  return match ? `0x${match[1].toUpperCase().padStart(8, '0')}` : null;
}

function describeUse(use: GameStringUse): string {
  if (use.kind === 'catalog') {
    // catalog_text: the key sits somewhere in that catalog entry (name, description or unlock hint).
    if (use.field === 'catalog_text') return `${use.class} text (name, description or unlock hint)`;
    return use.field === 'catalog_description' ? 'Build/Buy object description' : 'Build/Buy object name';
  }
  const owner = [use.class, use.name].filter(Boolean).join(' ');
  return `${use.field} of ${owner || 'tuning'} (${use.pack})`;
}

const SIM_PRONOUN_SLOT = /\{(\d+)\.SimPronoun\w*(?:\|\w+)?\}/g;

/** Prompt lines saying where the game shows this string, and whether Sim gender may change its wording. */
export function formatGameStringContext(
  context: GameStringContextInput | null,
  englishText = '',
  maxUses = 3
): string[] {
  if (!context) return [];
  const lines: string[] = [];
  const uses = [...new Set(context.contexts.map(describeUse))];
  if (uses.length > 0) {
    const more = uses.length > maxUses ? ` (+${uses.length - maxUses} more)` : '';
    lines.push(`gameUsage: ${uses.slice(0, maxUses).join('; ')}${more}`);
  }
  if (context.genderSlots.length > 0) {
    const locales = [...new Set(context.genderLocales)].join(', ');
    // The syntax check only accepts a new {Mn.}{Fn.} pair in place of a {n.SimPronoun…} token of the same slot.
    const pronounSlots = new Set([...englishText.matchAll(SIM_PRONOUN_SLOT)].map((m) => Number(m[1])));
    const branchable = context.genderSlots.filter((slot) => pronounSlots.has(slot));
    const advice = branchable.length > 0
      ? `where the Vietnamese wording differs by gender, write ${branchable.map((slot) => `{M${slot}.…}{F${slot}.…}`).join(' ')} in place of that Sim's pronoun token.`
      : 'pick Vietnamese wording that fits either gender; do not add new {M…}{F…} branches.';
    lines.push(`genderHint: ${locales} split this string by the gender of Sim ${context.genderSlots.join(', ')}; ${advice}`);
  }
  return lines;
}
