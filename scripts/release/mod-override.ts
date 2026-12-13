import path from 'node:path';
import { writeStblPackage } from '../../lib/package-writer';
import { normalizeStblText, writeStbl } from '../../lib/stbl-writer';
import { readPackageStbls, stripTestMarker, type StblResource } from './package-readback';

/**
 * Translation override for a mod's own string tables. The game keeps the first copy of a resource it loads and
 * loads packages in name order, so the override reuses the mod's exact type, group and instance and its file name
 * starts with "!" to sort before the mod (the convention of PlumbBuddy's Parlay `.l10n.package` files).
 * Every key of the mod's table is kept: keys the hub has approved text for take it, the rest keep the mod's text,
 * because the override replaces the whole table.
 */

const LOCALE_SHIFT = BigInt(56);
const ENGLISH = BigInt(0);

/** The mod's English tables (locale byte 0x00), the slot the hub's Vietnamese goes to. */
export function englishTables(modPackage: Uint8Array): StblResource[] {
  return readPackageStbls(modPackage).filter((table) => table.instance >> LOCALE_SHIFT === ENGLISH);
}

export function overrideFilename(modFile: string, testMode: boolean): string {
  return `!${path.basename(modFile, path.extname(modFile))}.vi-VN.l10n${testMode ? '-TEST' : ''}.package`;
}

/** `hub` holds the exporter's text per key (test markers included for the test variant). */
export function buildModOverride(tables: StblResource[], hub: Map<number, string>) {
  if (tables.length === 0) throw new Error('The mod package has no English string table to override.');
  let replaced = 0;
  const resources = tables.map((table) => ({
    instance: table.instance,
    group: table.group,
    stbl: writeStbl(
      [...table.strings].map(([key, text]) => {
        const translated = hub.get(key);
        if (translated !== undefined) replaced += 1;
        return { instance_id: `0x${key.toString(16)}`, text: translated ?? text };
      })
    ),
  }));
  const modKeys = new Set(tables.flatMap((table) => [...table.strings.keys()]));
  // Hub keys the mod no longer has: their text would be lost, so the caller reports them.
  const unusedKeys = [...hub.keys()].filter((key) => !modKeys.has(key));
  return { binary: writeStblPackage(resources), replaced, unusedKeys };
}

export interface OverrideCheck {
  tables: number;
  keys: number;
  translated: number;
  /** "0xKEY": mod key absent from the override, or a table missing or with another group */
  missing: string[];
  /** "0xKEY": translated key whose text differs from the hub, or kept key whose text differs from the mod */
  mismatch: string[];
  ok: boolean;
}

/** Reads the override back and checks it table by table against the mod and the hub's approved text. */
export function checkModOverride(
  overrideBytes: Uint8Array,
  tables: StblResource[],
  expected: Map<number, string>,
  testVariant: boolean
): OverrideCheck {
  const written = new Map(readPackageStbls(overrideBytes).map((table) => [`${table.group}:${table.instance}`, table]));
  const check: OverrideCheck = { tables: written.size, keys: 0, translated: 0, missing: [], mismatch: [], ok: false };
  for (const table of tables) {
    const copy = written.get(`${table.group}:${table.instance}`);
    for (const [key, modText] of table.strings) {
      const hex = `0x${key.toString(16).toUpperCase().padStart(8, '0')}`;
      const raw = copy?.strings.get(key);
      if (raw === undefined) {
        check.missing.push(hex);
        continue;
      }
      check.keys += 1;
      const want = expected.get(key);
      const text = want !== undefined && testVariant ? stripTestMarker(key, raw) : raw;
      if (want !== undefined) check.translated += 1;
      // The writer stores line breaks as a literal \n, so the mod's own text is compared in that form.
      if (text !== (want ?? normalizeStblText(modText))) check.mismatch.push(hex);
    }
  }
  check.ok = check.tables === tables.length && check.missing.length === 0 && check.mismatch.length === 0;
  return check;
}
