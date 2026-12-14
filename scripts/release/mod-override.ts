import path from 'node:path';
import { writeStblPackage } from '../../lib/package-writer';
import { writeStbl } from '../../lib/stbl-writer';
import { readPackageStbls, stripTestMarker, type StblResource } from './package-readback';

/**
 * Translation override for a mod's own string tables. The game keeps the first copy of a resource it loads and
 * loads packages in name order, so the override reuses the mod's exact type, group and instance and its file name
 * starts with "!" to sort before the mod (the convention of PlumbBuddy's Parlay `.l10n.package` files).
 * Every key of the mod's table is kept: keys the hub has approved text for take it, the rest keep the mod's text
 * byte for byte, because the override replaces the whole table.
 * shortcut: per-string flags are written as 0 (the reader drops them; game and mod tables use 0); keep them if a mod sets any.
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
        // Both texts were read from an STBL (the exporter's package or the mod), so neither is normalized again.
        return { instance_id: `0x${key.toString(16)}`, text: translated ?? text, raw: true };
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
  /** "0xKEY": key in the override that the mod's table does not have */
  extra: string[];
  /** "0xKEY": approved hub key that no table of the mod has, so its text is lost */
  notInMod: string[];
  /** test variant only: translated keys written without the marker */
  unmarked: number;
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
  const check: OverrideCheck = {
    tables: written.size,
    keys: 0,
    translated: 0,
    missing: [],
    mismatch: [],
    extra: [],
    notInMod: [],
    unmarked: 0,
    ok: false,
  };
  const hex = (key: number) => `0x${key.toString(16).toUpperCase().padStart(8, '0')}`;
  const modKeys = new Set<number>();
  for (const table of tables) {
    const copy = written.get(`${table.group}:${table.instance}`);
    for (const key of copy?.strings.keys() ?? []) {
      if (!table.strings.has(key)) check.extra.push(hex(key));
    }
    for (const [key, modText] of table.strings) {
      modKeys.add(key);
      const raw = copy?.strings.get(key);
      if (raw === undefined) {
        check.missing.push(hex(key));
        continue;
      }
      check.keys += 1;
      const want = expected.get(key);
      const text = want !== undefined && testVariant ? stripTestMarker(key, raw) : raw;
      if (want !== undefined) {
        check.translated += 1;
        if (testVariant && text === raw) check.unmarked += 1;
      }
      if (text !== (want ?? modText)) check.mismatch.push(hex(key));
    }
  }
  for (const key of expected.keys()) {
    if (!modKeys.has(key)) check.notInMod.push(hex(key));
  }
  check.ok =
    check.tables === tables.length &&
    check.missing.length === 0 &&
    check.mismatch.length === 0 &&
    check.extra.length === 0 &&
    check.notInMod.length === 0 &&
    // The marker is skipped only when it would overflow the STBL limit; a test package with no marker at all is wrong.
    !(testVariant && check.translated > 0 && check.unmarked === check.translated);
  return check;
}
