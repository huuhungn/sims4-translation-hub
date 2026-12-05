import { parseStblKey } from '@/lib/stbl-writer';

/**
 * Test-package marker: prefixes a string with "[XXXX] ", the last 4 hex digits (uppercase)
 * of its 32-bit STBL key, so in-game text shows which strings come from this hub and which key they use.
 * ASCII only because the game font may lack other glyphs. Idea from Translate Toolkit's podebug (GPL); no code reused.
 */
export function markTestString(key: string | number, text: string): string {
  const id = typeof key === 'number' ? key : parseStblKey(key);
  return `[${(id & 0xffff).toString(16).toUpperCase().padStart(4, '0')}] ${text}`;
}
