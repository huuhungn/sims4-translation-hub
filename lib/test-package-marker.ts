import { normalizeStblText, parseStblKey, STBL_MAX_STRING_BYTES } from '@/lib/stbl-writer';

/**
 * Test-package marker: prefixes a string with "[XXXX] ", the last 4 hex digits (uppercase)
 * of its 32-bit STBL key, so in-game text shows which strings come from this hub and which key they use.
 * ASCII only because the game font may lack other glyphs. Idea from Translate Toolkit's podebug (GPL); no code reused.
 */
export function markTestString(key: string | number, text: string): string {
  const id = typeof key === 'number' ? key : parseStblKey(key);
  return `[${(id & 0xffff).toString(16).toUpperCase().padStart(4, '0')}] ${text}`;
}

/** Marks the string unless the marker would push it past the STBL size limit; then the plain text is kept. */
export function markTestStringIfFits(key: string | number, text: string): string {
  const marked = markTestString(key, text);
  return new TextEncoder().encode(normalizeStblText(marked)).length <= STBL_MAX_STRING_BYTES ? marked : text;
}
