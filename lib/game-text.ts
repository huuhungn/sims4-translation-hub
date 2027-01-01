import { textForGender } from '@/lib/gender-preview';

/** A run of text with one look. `sample` marks words the game fills in, here with an example. */
export type GameTextRun = { text: string; bold?: boolean; italic?: boolean; color?: string; sample?: boolean };

const SIMS = {
  M: [['Minh', 'Trần'], ['Nam', 'Lê'], ['Quân', 'Phạm']],
  F: [['Lan', 'Trần'], ['Mai', 'Lê'], ['Hoa', 'Phạm']],
};

const VALUES: Record<string, string> = {
  number: '3',
  money: '§250',
  objectname: 'Ghế Bành',
  objectcatalogname: 'Ghế Bành',
  timeshort: '18:00',
  timelong: '18:00',
  timespan: '2 giờ',
  timespanshort: '2 giờ',
  dayofweekshort: 'T7',
  dayofweeklong: 'Thứ Bảy',
};

/** What the game would write for a token such as {0.SimFirstName}; null for a token without an example. */
function sampleFor(slot: number, kind: string, format: string, gender: 'M' | 'F'): string | null {
  const name = kind.toLowerCase();
  const [first, last] = SIMS[gender][slot % SIMS[gender].length];
  let value: string | undefined;
  if (name.startsWith('simfirstname')) value = first;
  else if (name === 'simlastname') value = last;
  else if (name.startsWith('simname')) value = `${first} ${last}`;
  else if (name.startsWith('simpronoun')) value = gender === 'M' ? 'cậu ấy' : 'cô ấy';
  else value = VALUES[name];
  if (value === undefined) return null;
  return /xxupper/i.test(format) ? value[0].toUpperCase() + value.slice(1) : value;
}

const PIECE = /<(\/?)([a-z]+)([^<>]*)>|\{(\d+)\.(\w+)((?:\|[^{}]*)?)\}/gi;

/** The stored text as the game draws it: one gender, example values for the tokens, and the tags turned into looks. */
export function renderGameText(stored: string, gender: 'M' | 'F'): GameTextRun[] {
  const text = textForGender(stored, gender).replace(/\\n/g, '\n').replace(/<br\s*\/?>/gi, '\n');
  const runs: GameTextRun[] = [];
  const open: Array<{ tag: string; look: Omit<GameTextRun, 'text' | 'sample'> }> = [];
  const push = (value: string, sample = false) => {
    if (value) runs.push({ text: value, ...Object.assign({}, ...open.map((entry) => entry.look)), ...(sample ? { sample } : {}) });
  };

  let from = 0;
  for (const match of text.matchAll(PIECE)) {
    push(text.slice(from, match.index));
    from = match.index + match[0].length;
    const [whole, closing, rawTag, attributes, slot, kind, format] = match;
    if (kind) {
      push(sampleFor(Number(slot), kind, format, gender) ?? whole, true);
      continue;
    }
    const tag = rawTag.toLowerCase();
    if (closing) {
      const at = open.map((entry) => entry.tag).lastIndexOf(tag);
      if (at >= 0) open.splice(at, 1);
      continue;
    }
    if (tag === 'li') push(runs.length > 0 ? '\n• ' : '• ');
    const color = /color\s*=\s*['"]?\s*(#[0-9a-f]{6})\b/i.exec(attributes)?.[1];
    open.push({ tag, look: tag === 'b' ? { bold: true } : tag === 'i' ? { italic: true } : color ? { color } : {} });
  }
  push(text.slice(from));
  return runs;
}

export type GameFrame = 'moodlet' | 'bubble' | 'choice' | 'notification' | 'card';

/** The part of the game's interface that shows a string, from the tuning class and field that use it. */
export function gameFrameOf(use: { class: string; field: string }): GameFrame {
  if (use.class === 'Buff') return 'moodlet';
  if (/^_?display_name/.test(use.field) && (use.class === 'PieMenuCategory' || /Interaction$/.test(use.class))) return 'bubble';
  if (/Interaction$/.test(use.class) && use.field.startsWith('display_text')) return 'choice';
  if (/^(text|title|notification)\//.test(use.field)) return 'notification';
  return 'card';
}

// The gender-neutral copy of a name is left out: it only repeats the name beside it.
const HEADING = /(display_)?(name|title|display_text)$/i;
const BODY = /(description|tooltip|text)$/i;

const lastPart = (field: string) => field.replace(/\/(enabled|single)$/, '');

/** Whether a field holds the heading of its object rather than the body. */
export function isHeadingField(field: string): boolean {
  return HEADING.test(lastPart(field).replace(/_gender_neutral$/, ''));
}

/** The string shown next to this one: the description of a name, the title of a text. Null when the object has none or several. */
export function findPartner<T extends { field: string; stringKey: string }>(field: string, stringKey: string, strings: T[]): T | null {
  const own = lastPart(field).replace(/_gender_neutral$/, '');
  const [mine, other] = isHeadingField(field) ? [HEADING, BODY] : [BODY, HEADING];
  const others = strings.filter((entry) => {
    const part = lastPart(entry.field);
    return entry.stringKey !== stringKey && other.test(part) && isHeadingField(entry.field) !== isHeadingField(field);
  });
  const sameStem = others.filter((entry) => lastPart(entry.field).replace(other, '') === own.replace(mine, ''));
  const candidates = sameStem.length > 0 ? sameStem : others;
  return candidates.length === 1 ? candidates[0] : null;
}
