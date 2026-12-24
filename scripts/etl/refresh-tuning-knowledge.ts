/**
 * refresh-tuning-knowledge.ts
 *
 * Brings tuning knowledge up to the game version loaded in game_string_contexts, without a tuning XML dump:
 * 1. Existing tuning chunks: linked English strings that changed in the hub get the current text
 *    (summary lines follow; embeddings of changed chunks are reset by upsertBatch).
 * 2. Tuning or SimData instances in game_string_contexts that no tuning chunk names yet get a new chunk.
 * Rows are never marked missing: most game tuning is now binary and only partly readable, so absence proves nothing.
 *
 * Usage: npx tsx scripts/etl/refresh-tuning-knowledge.ts [--dry-run]
 */
import { randomUUID } from 'node:crypto';
import '../../lib/env-loader-config';
import { sql } from 'drizzle-orm';
import {
  ensureTuningImportRun,
  finalizeTuningImportRun,
  formatRole,
  formatTitle,
  TUNING_TYPE_DISPLAY,
  upsertBatch,
  type TuningRecord,
} from './parse-tuning-xmls';

const MAX_LINES = 8;
const truncate = (text: string) => (text.length > 120 ? text.slice(0, 117) + '...' : text);
const hexKey = (id: string) => '0x' + Number.parseInt(id.replace(/^0x/i, ''), 16).toString(16).toUpperCase().padStart(8, '0');

type Use = { pack: string; kind: string; class: string; type: string; name: string; field: string };
/** key ("0x" + 8 hex) -> pack ("BG", "EP01", ...) -> English text */
export type EnglishByPack = Map<string, Map<string, string>>;

/** The key's text in this pack, or its only text when every pack agrees; undefined when packs differ. */
export function englishFor(english: EnglishByPack, key: string, pack: string): string | undefined {
  const texts = english.get(key);
  if (!texts) return undefined;
  const own = texts.get(pack);
  if (own !== undefined) return own;
  const distinct = new Set(texts.values());
  return distinct.size === 1 ? [...distinct][0] : undefined;
}

export function refreshedRecord(row: TuningRecord & { summary: string }, english: EnglishByPack): TuningRecord | null {
  const linkedStrings: Record<string, string> = { ...row.linkedStrings };
  let summary = row.summary;
  let changed = false;
  let cursor = 0; // summary lines follow linkedStringIds order, so each search starts after the previous line
  for (const [index, id] of row.linkedStringIds.entries()) {
    const before = linkedStrings[id];
    const now = englishFor(english, hexKey(id), row.pack);
    const shown = index < MAX_LINES && before !== undefined ? `: "${truncate(before)}"` : null;
    const at = shown ? summary.indexOf(shown, cursor) : -1;
    if (now !== undefined && before !== undefined && now !== before) {
      linkedStrings[id] = now;
      changed = true;
      if (at >= 0) {
        const replacement = `: "${truncate(now)}"`;
        summary = summary.slice(0, at) + replacement + summary.slice(at + shown!.length);
        cursor = at + replacement.length;
        continue;
      }
    }
    if (at >= 0) cursor = at + shown!.length;
  }
  return changed ? { ...row, linkedStrings, summary } : null;
}

/** `known` holds lower-case tuning names: an instance id is a hash of its name, and packs differ between sources. */
export function newInstanceRecords(contexts: Array<{ key: string; uses: Use[] }>, english: EnglishByPack, known: Set<string>): TuningRecord[] {
  // shortcut: contexts keep at most 6 uses per key, so a string shared by many instances may miss some; use a full dump if that matters.
  const groups = new Map<string, { pack: string; name: string; cls: string; type: string; strings: Array<[string, string, string]> }>();
  for (const { key, uses } of contexts) {
    for (const use of uses) {
      if ((use.kind !== 'tuning' && use.kind !== 'simdata') || !use.name) continue;
      const id = use.name.toLowerCase();
      const text = englishFor(english, key, use.pack);
      if (known.has(id) || text === undefined) continue;
      const group = groups.get(id) ?? { pack: use.pack, name: use.name, cls: use.class, type: use.type || use.class, strings: [] };
      if (!group.strings.some(([k]) => k === key)) group.strings.push([key, use.field.split('/').pop() || 'text', text]);
      groups.set(id, group);
    }
  }
  return [...groups.values()].map((group) => {
    const typeLabel = TUNING_TYPE_DISPLAY[group.type] ?? group.type;
    const ids = group.strings.map(([key]) => key.replace(/^0x/, '0X'));
    const linkedStrings = Object.fromEntries(group.strings.map(([key, , text]) => [key.replace(/^0x/, '0X'), text]));
    const lines = group.strings.slice(0, MAX_LINES).map(([, field, text]) => `${formatRole(field)}: "${truncate(text)}"`);
    return {
      sourceKey: `game-context:${group.pack}:${group.type}:${group.name}`,
      pack: group.pack,
      tuningType: group.type,
      tuningName: group.name,
      tuningClass: group.cls,
      title: formatTitle(group.name, group.type, typeLabel),
      summary: [`[${typeLabel}] ${group.name} (${group.pack})`, ...lines].join('\n'),
      linkedStringIds: ids,
      linkedStrings,
    };
  });
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const { db } = await import('../../db');
  const englishRows = await db.execute<{ k: string; p: string; t: string }>(sql`
    select upper(string_key) k, dlc_tag p, english_text t from translations where source_scope_kind = 'pack'`);
  const english: EnglishByPack = new Map();
  for (const r of englishRows) {
    const key = r.k.replace(/^0X/, '0x');
    if (!english.has(key)) english.set(key, new Map());
    english.get(key)!.set(r.p === 'BASE_GAME' ? 'BG' : r.p, r.t);
  }
  const existing = await db.execute<Record<string, unknown>>(sql`
    select source_key, pack, tuning_type, tuning_name, tuning_class, title, summary, linked_string_ids, linked_strings
    from game_knowledge_base where source_type = 'tuning' and chunk_index = 0`);
  const known = new Set<string>();
  const refreshed: TuningRecord[] = [];
  for (const r of existing) {
    known.add(String(r.tuning_name).toLowerCase());
    const record = refreshedRecord({
      sourceKey: String(r.source_key), pack: String(r.pack), tuningType: String(r.tuning_type), tuningName: String(r.tuning_name),
      tuningClass: String(r.tuning_class), title: String(r.title), summary: String(r.summary),
      linkedStringIds: r.linked_string_ids as string[], linkedStrings: r.linked_strings as Record<string, string>,
    }, english);
    if (record) refreshed.push(record);
  }
  const contextRows = await db.execute<{ string_key: string; contexts: Use[] }>(sql`select string_key, contexts from game_string_contexts order by string_key`);
  const added = newInstanceRecords(contextRows.map((r) => ({ key: r.string_key, uses: r.contexts })), english, known);
  console.log(`[refresh-tuning-knowledge] existing ${existing.length}, text refreshed ${refreshed.length}, new instances ${added.length}`);
  for (const record of [...refreshed.slice(0, 2), ...added.slice(0, 2)]) console.log(record.sourceKey, '\n' + record.summary);
  if (dryRun) process.exit(0);
  const importRunId = randomUUID();
  const records = [...refreshed, ...added];
  await ensureTuningImportRun(importRunId, records.length, false, { dryRun, limit: 0, packFilter: null, xmlRoot: '', stblPath: '' });
  let upserted = 0;
  for (let i = 0; i < records.length; i += 500) upserted += await upsertBatch(records.slice(i, i + 500), importRunId);
  await finalizeTuningImportRun(importRunId, upserted, false);
  console.log(`[refresh-tuning-knowledge] upserted ${upserted}`);
  process.exit(0);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
