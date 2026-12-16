// Dictionary ingest lifecycle (W5-09, the DB half of tests F7): one scenario over the BASE_GAME, FP01 and EC01 packs on
// the W2-05a seeds (approved, human_edited and pending per pack). Steps: a merge source upload (unchanged, changed and
// new keys), a merge_mark_missing source upload over 2 chunks that leaves out one BASE_GAME and one FP01 key and the
// whole EC01 pack, then a Vietnamese dictionary upload and a simple Vietnamese upload. After each step the source
// lifecycle, source_import_runs and the seeded translations are recorded; at the end the written rows. Pinned in
// tests/fixtures/dictionary/ingest.expected.json. The per-status protection cases stay in W2-05a.
// Regenerate the fixture (only when a reviewed behaviour change requires it):
//   UPDATE_DICTIONARY_INGEST_LIFECYCLE_FIXTURE=1 npm run test:db
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { asc } from 'drizzle-orm';
import { db } from '@/db';
import {
  auditLog,
  lot51StringSources,
  sourceImportRuns,
  translationSuggestions,
  translations,
  translationVersions,
} from '@/db/schema';
import {
  ingestSimpleVietnameseTranslations,
  ingestSourceDictionaryPayload,
  ingestTranslationDictionaryPayload,
} from '@/services/dictionary.service';
import type { TranslationStatus } from '@/types';
import { registerTestDatabaseHooks } from './harness';
import { recordQueuedJobs } from './queue-recorder';
import { englishText, seedIngestRows, type IngestSeedSpec } from './seed-dictionary-ingest';
import { SEED_EDITED_AT } from './seed-translation-statuses';

registerTestDatabaseHooks();
// Same raw-env defaults as the W2-05a test (the runner sets SKIP_ENV_VALIDATION).
process.env.DICTIONARY_REFERENCE_VECTOR_LOCALES ??= 'English';
process.env.DICTIONARY_REFERENCE_AUTO_INDEX_ON_UPLOAD ??= '0';

const FIXTURE = 'tests/fixtures/dictionary/ingest.expected.json';
const UPDATE = process.env.UPDATE_DICTIONARY_INGEST_LIFECYCLE_FIXTURE === '1';
const RUNS = {
  merge: '00000000-0000-4000-8000-00000000b001',
  markMissing: '00000000-0000-4000-8000-00000000b002',
  target: '00000000-0000-4000-8000-00000000b003',
  simple: '00000000-0000-4000-8000-00000000b004',
};
const PACKS = ['BASE_GAME', 'FP01', 'EC01'] as const;
const STATUSES = ['approved', 'human_edited', 'pending'] as const satisfies readonly TranslationStatus[];
const SPECS: IngestSeedSpec[] = PACKS.flatMap((pack) => STATUSES.map((status) => ({ pack, status })));
const NEW_KEYS = { FP01: '0x000000000000A0F1', EC01: '0x000000000000A0F2' };

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

// Stable form for the fixture: the seed time stays, any other time becomes '<now>', known ids get names.
function normalize(value: unknown, ids: Map<string, string>): unknown {
  if (value instanceof Date) value = value.toISOString();
  if (typeof value === 'string') {
    if (ids.has(value)) return ids.get(value);
    if (ISO_TIME.test(value)) return value === SEED_EDITED_AT.toISOString() ? value : '<now>';
    return value;
  }
  if (Array.isArray(value)) return value.map((item) => normalize(item, ids));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalize(item, ids)]));
  }
  return value;
}

test('merge, chunked merge_mark_missing and both target uploads over BASE_GAME, FP01 and EC01', async () => {
  const seeded = await seedIngestRows(SPECS);
  const label = (index: number) => `${SPECS[index].pack}:${SPECS[index].status}`;
  const sourceOf = (pack: string, status: TranslationStatus) =>
    seeded.sources[SPECS.findIndex((spec) => spec.pack === pack && spec.status === status)];
  const ids = new Map<string, string>([[seeded.assignment.projectId, '<project>']]);
  for (const [name, id] of Object.entries(RUNS)) ids.set(id, `<run-${name}>`);
  for (const [pack, id] of seeded.fileByPack) ids.set(id, `<file-${pack}>`);
  seeded.sources.forEach((source, index) => ids.set(source.id, `<source-${label(index)}>`));

  const sourcePayload = (pack: string, status: TranslationStatus, text = englishText(status, pack)) => ({
    instance_id: sourceOf(pack, status).instanceId,
    text,
    pack,
    locale: 'English',
  });
  const newSource = (pack: keyof typeof NEW_KEYS) => ({
    instance_id: NEW_KEYS[pack],
    text: `New English source ${pack}`,
    pack,
    locale: 'English',
  });

  const steps: Record<string, unknown> = {};
  // Lifecycle columns of every source row, every import run, and the changed columns of every seeded translation.
  async function snapshot(name: string, returns: unknown) {
    const sources = await db.select().from(lot51StringSources).orderBy(asc(lot51StringSources.instanceId));
    const rows = await db.select().from(translations).orderBy(asc(translations.id));
    const byId = new Map(rows.map((row) => [row.id, row]));
    steps[name] = normalize(
      {
        returns,
        sources: sources.map((source) => ({
          instanceId: source.instanceId,
          pack: source.pack,
          value: source.value,
          sourceLifecycle: source.sourceLifecycle,
          missingSince: source.missingSince,
          lastImportRunId: source.lastImportRunId,
          lastImportState: source.lastImportState,
          lastChangedAt: source.lastChangedAt,
        })),
        sourceImportRuns: await db.select().from(sourceImportRuns).orderBy(asc(sourceImportRuns.createdAt), asc(sourceImportRuns.id)),
        translations: Object.fromEntries(
          seeded.rows.map((row, index) => {
            const now = byId.get(row.id)!;
            const changed = (Object.keys(now) as Array<keyof typeof now>)
              .filter((key) => JSON.stringify(row[key]) !== JSON.stringify(now[key]))
              .sort();
            return [label(index), Object.fromEntries(changed.map((key) => [key, now[key]]))];
          }),
        ),
      },
      ids,
    );
    return sources;
  }
  const missingKeys = (sources: Array<typeof lot51StringSources.$inferSelect>) =>
    sources.filter((source) => source.sourceLifecycle === 'missing').map((source) => `${source.pack}:${source.instanceId}`).sort();

  // 1. merge: every seeded source (FP01 approved with a changed text) plus one new key in FP01 and EC01.
  const afterMerge = await snapshot(
    'merge',
    await ingestSourceDictionaryPayload(
      [
        ...SPECS.map(({ pack, status }) =>
          sourcePayload(pack, status, pack === 'FP01' && status === 'approved' ? `Changed ${englishText(status, pack)}` : undefined),
        ),
        newSource('FP01'),
        newSource('EC01'),
      ],
      { importRunId: RUNS.merge },
    ),
  );

  for (const [pack, key] of Object.entries(NEW_KEYS)) {
    ids.set(afterMerge.find((source) => source.instanceId === key)!.id, `<source-${pack}:new>`);
  }

  // 2. merge_mark_missing in 2 chunks of one run: BASE_GAME pending and FP01 approved are left out, EC01 is not sent.
  const markMissing = { importRunId: RUNS.markMissing, mode: 'merge_mark_missing' as const, totalChunks: 2 };
  const afterChunk1 = await snapshot(
    'markMissingChunk1',
    await ingestSourceDictionaryPayload(
      [sourcePayload('BASE_GAME', 'approved'), sourcePayload('BASE_GAME', 'human_edited'), sourcePayload('FP01', 'human_edited')],
      { ...markMissing, chunkIndex: 1 },
    ),
  );
  assert.deepEqual(missingKeys(afterChunk1), [], 'nothing is marked missing before the final chunk');
  const afterChunk2 = await snapshot(
    'markMissingChunk2',
    await ingestSourceDictionaryPayload([sourcePayload('FP01', 'pending'), newSource('FP01')], { ...markMissing, chunkIndex: 2 }),
  );
  assert.deepEqual(
    missingKeys(afterChunk2),
    [`BASE_GAME:${sourceOf('BASE_GAME', 'pending').instanceId}`, `FP01:${sourceOf('FP01', 'approved').instanceId}`].sort(),
    'the final chunk marks only the left-out keys of the packs the run saw',
  );

  // 3. Vietnamese dictionary upload: a key whose source is now missing, EC01 approved and pending, the new EC01 key.
  const vietnamese = (instanceId: string, pack: string) => ({ instance_id: instanceId, text: `Bản nhập ${pack} ${instanceId}`, pack, locale: 'Vietnamese' });
  await snapshot(
    'targetUpload',
    await ingestTranslationDictionaryPayload(
      [
        vietnamese(sourceOf('FP01', 'approved').instanceId, 'FP01'),
        vietnamese(sourceOf('EC01', 'approved').instanceId, 'EC01'),
        vietnamese(sourceOf('EC01', 'pending').instanceId, 'EC01'),
        vietnamese(NEW_KEYS.EC01, 'EC01'),
      ],
      { importRunId: RUNS.target },
    ),
  );

  // 4. Simple Vietnamese upload (keys only): a missing-source key, FP01 and EC01 human_edited, the new FP01 key.
  await snapshot(
    'simpleUpload',
    await ingestSimpleVietnameseTranslations(
      [
        sourceOf('BASE_GAME', 'pending').instanceId,
        sourceOf('FP01', 'human_edited').instanceId,
        sourceOf('EC01', 'human_edited').instanceId,
        NEW_KEYS.FP01,
      ].map((key) => ({ Key: key, 'Translated Text': `Bản nhập đơn ${key}` })),
      { importRunId: RUNS.simple },
    ),
  );

  const seededIds = new Set(seeded.rows.map((row) => row.id));
  const recorded = {
    wave: 'W5-09',
    ...(normalize(
    {
      steps,
      insertedTranslations: (await db.select().from(translations).orderBy(asc(translations.id))).filter((row) => !seededIds.has(row.id)),
      translationVersions: await db.select().from(translationVersions).orderBy(asc(translationVersions.id)),
      translationSuggestions: await db.select().from(translationSuggestions).orderBy(asc(translationSuggestions.id)),
      auditLog: await db.select().from(auditLog).orderBy(asc(auditLog.id)),
      queuedJobs: await recordQueuedJobs(),
    },
    ids,
  ) as Record<string, unknown>),
  };

  // Approved and human_edited rows keep their text and status through every step, missing sources included.
  const finalRows = new Map((await db.select().from(translations)).map((row) => [row.id, row]));
  seeded.rows.forEach((row, index) => {
    if (row.status !== 'approved' && row.status !== 'human_edited') return;
    assert.equal(finalRows.get(row.id)?.vietnameseText, row.vietnameseText, label(index));
    assert.equal(finalRows.get(row.id)?.status, row.status, label(index));
  });

  if (UPDATE) {
    writeFileSync(FIXTURE, `${JSON.stringify(recorded, null, 2)}\n`);
    return;
  }
  // The literal path (same as FIXTURE) lets tests/text-assert-ratchet.test.ts resolve this read as a fixture read.
  assert.deepEqual(recorded, JSON.parse(readFileSync('tests/fixtures/dictionary/ingest.expected.json', 'utf8')));
});
