// Fresh-DB replay check (W0-08b, SPEC constraint 9): the schema that db/migrations builds on an empty database
// (tests/db/setup.ts) must equal the live catalog captured by W0-06 in tests/fixtures/db/live-schema-objects.json.
// The only allowed differences are listed in tests/db/fresh-replay-known-gaps.json, each with the wave that removes
// it; an entry that no longer matches a real difference fails too, so a repair wave must delete its entries.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { sql } from 'drizzle-orm';
import { db } from '@/db';
import { assertTestTargets } from './harness';

type Column = { name: string; type: string; notNull: boolean; default: string | null };
type Catalog = {
  enums: { name: string; labels: string[] }[];
  tables: { name: string; schema: string; columns: Column[] }[];
  indexes: { name: string; table: string; definition: string }[];
  extensions: { name: string; version: string }[];
  constraints: { name: string; type: string; table: string; definition: string }[];
};
type Difference = { object: string; kind: 'live-only' | 'fresh-only' | 'differs'; live?: string; fresh?: string };
// A `differs` gap also records both values, so a later change to the same object is not hidden by the entry.
type KnownGap = Difference & { reason: string; removedBy: string };

after(() => db.$client.end());

/** One string per catalog object, keyed by object; the same keys and values for both catalogs. */
function flattenCatalog(catalog: Catalog): Map<string, string> {
  const objects = new Map<string, string>();
  for (const e of catalog.enums) objects.set(`enum ${e.name}`, e.labels.join(', '));
  for (const t of catalog.tables) {
    objects.set(`table ${t.schema}.${t.name}`, '');
    for (const c of t.columns) {
      objects.set(`column ${t.schema}.${t.name}.${c.name}`, `${c.type}${c.notNull ? ' not null' : ''} default ${c.default ?? 'none'}`);
    }
  }
  for (const i of catalog.indexes) objects.set(`index ${i.name}`, i.definition);
  // Versions come from the Postgres image, not from db/migrations, so only the extension names are compared.
  for (const x of catalog.extensions) objects.set(`extension ${x.name}`, '');
  for (const c of catalog.constraints) objects.set(`constraint ${c.table}.${c.name}`, `${c.type} ${c.definition}`);
  return objects;
}

function diffCatalogs(live: Map<string, string>, fresh: Map<string, string>): Difference[] {
  const differences: Difference[] = [];
  for (const [object, value] of live) {
    if (!fresh.has(object)) differences.push({ object, kind: 'live-only', live: value });
    else if (fresh.get(object) !== value) differences.push({ object, kind: 'differs', live: value, fresh: fresh.get(object) });
  }
  for (const [object, value] of fresh) {
    if (!live.has(object)) differences.push({ object, kind: 'fresh-only', fresh: value });
  }
  return differences.sort((a, b) => a.object.localeCompare(b.object));
}

/** The fresh catalog in the shape of the W0-06 fixture (same catalog functions: format_type, pg_get_expr, ...). */
async function readFreshCatalog(): Promise<Catalog> {
  const schemas = sql`('public', 'drizzle')`;
  const enums = await db.execute<{ name: string; labels: string[] }>(sql`
    select t.typname as name, array_agg(e.enumlabel order by e.enumsortorder)::text[] as labels
    from pg_type t join pg_enum e on e.enumtypid = t.oid join pg_namespace n on n.oid = t.typnamespace
    where n.nspname in ${schemas} group by t.typname`);
  const columns = await db.execute<Column & { schema: string; table: string }>(sql`
    select n.nspname as schema, c.relname as table, a.attname as name, format_type(a.atttypid, a.atttypmod) as type,
      a.attnotnull as "notNull", pg_get_expr(d.adbin, d.adrelid) as default
    from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
    where c.relkind in ('r', 'p') and n.nspname in ${schemas} and a.attnum > 0 and not a.attisdropped`);
  const tables = new Map<string, Catalog['tables'][number]>();
  for (const { schema, table, ...column } of columns) {
    const key = `${schema}.${table}`;
    if (!tables.has(key)) tables.set(key, { name: table, schema, columns: [] });
    tables.get(key)!.columns.push(column);
  }
  const indexes = await db.execute<Catalog['indexes'][number]>(sql`
    select indexname as name, tablename as table, indexdef as definition from pg_indexes where schemaname in ${schemas}`);
  const extensions = await db.execute<Catalog['extensions'][number]>(sql`
    select extname as name, extversion as version from pg_extension`);
  const constraints = await db.execute<Catalog['constraints'][number]>(sql`
    select con.conname as name, con.contype::text as type, c.relname as table, pg_get_constraintdef(con.oid) as definition
    from pg_constraint con join pg_class c on c.oid = con.conrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ${schemas}`);
  return { enums: [...enums], tables: [...tables.values()], indexes: [...indexes], extensions: [...extensions], constraints: [...constraints] };
}

const gapKey = (gap: Difference) =>
  gap.kind === 'differs' ? `${gap.kind} ${gap.object}: ${gap.live} -> ${gap.fresh}` : `${gap.kind} ${gap.object}`;

test('the fresh migration replay builds the live schema, except the known gaps', async () => {
  assertTestTargets();
  const live: Catalog = JSON.parse(readFileSync('tests/fixtures/db/live-schema-objects.json', 'utf8'));
  const knownGaps: KnownGap[] = JSON.parse(readFileSync('tests/db/fresh-replay-known-gaps.json', 'utf8')).gaps;
  const differences = diffCatalogs(flattenCatalog(live), flattenCatalog(await readFreshCatalog()));

  const known = new Set(knownGaps.map(gapKey));
  const found = new Set(differences.map(gapKey));
  assert.deepEqual(
    differences.filter((d) => !known.has(gapKey(d))),
    [],
    'fresh replay differs from the live schema; fix the migration chain, or list the gap with the wave that removes it',
  );
  assert.deepEqual(
    knownGaps.filter((g) => !found.has(gapKey(g))).map(gapKey),
    [],
    'known gaps that no longer differ; delete them from tests/db/fresh-replay-known-gaps.json',
  );
});

test('the catalog diff reports live-only, fresh-only and changed objects', () => {
  const live = new Map([['index a', 'x'], ['index b', 'y']]);
  const fresh = new Map([['index b', 'z'], ['index c', 'w']]);
  assert.deepEqual(diffCatalogs(live, fresh), [
    { object: 'index a', kind: 'live-only', live: 'x' },
    { object: 'index b', kind: 'differs', live: 'y', fresh: 'z' },
    { object: 'index c', kind: 'fresh-only', fresh: 'w' },
  ]);
});
