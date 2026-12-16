// Dictionary ingest protection (W2-05a): both ingest paths of services/dictionary.service.ts run against one seeded
// row per translation status, each with a differing Vietnamese text, once on an unchanged English source and once
// after an English source change (which runs markTranslationsStaleForChangedSources). Today's outcome is recorded in
// tests/fixtures/dictionary/ingest-protection.expected.json: an approved or (since W2-05b) human_edited row keeps its
// text and status and gets a candidate; other statuses are overwritten and set to needs_review. W2-06 adds the generic
// ingestDictionaryPayload entry and a merge_mark_missing source upload (markMissingDictionarySourcesForRun).
// Regenerate the fixture (only when a reviewed behaviour change requires it):
//   UPDATE_DICTIONARY_INGEST_FIXTURE=1 npm run test:db
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { asc } from 'drizzle-orm';
import { db } from '@/db';
import { auditLog, lot51StringSources, translationSuggestions, translations, translationVersions } from '@/db/schema';
import {
  ingestDictionaryPayload,
  ingestSimpleVietnameseTranslations,
  ingestSourceDictionaryPayload,
  ingestTranslationDictionaryPayload,
} from '@/services/dictionary.service';
import { ensureDefaultWorkspaceAssignment } from '@/services/project.service';
import { TRANSLATION_STATUSES, type TranslationStatus } from '@/types';
import { registerTestDatabaseHooks } from './harness';
import { recordQueuedJobs } from './queue-recorder';
import { seedTranslations } from './seed';
import { SEED_EDITED_AT, SEED_EDITED_BY } from './seed-translation-statuses';

registerTestDatabaseHooks();
// The runner sets SKIP_ENV_VALIDATION, so lib/env.ts hands back raw process.env without the schema defaults; without
// these the source branch of upsertDictionaryRecords throws on `undefined.split`, unlike on live.
process.env.DICTIONARY_REFERENCE_VECTOR_LOCALES ??= 'English';
process.env.DICTIONARY_REFERENCE_AUTO_INDEX_ON_UPLOAD ??= '0';

const FIXTURE = 'tests/fixtures/dictionary/ingest-protection.expected.json';
const UPDATE = process.env.UPDATE_DICTIONARY_INGEST_FIXTURE === '1';
// Base game only: the FP/EC prefixes map to the extra_content pack type, which a fresh DB lacks until W4-01.
const PACK = 'BASE_GAME';
const SOURCE_RUN_ID = '00000000-0000-4000-8000-00000000a051';
const TARGET_RUN_ID = '00000000-0000-4000-8000-00000000a052';

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const englishText = (status: TranslationStatus) => `English source ${status}`;
const importedText = (status: TranslationStatus) => `Bản nhập ${status}`;

async function seedIngestRows() {
  const sources = await db
    .insert(lot51StringSources)
    .values(
      TRANSLATION_STATUSES.map((status, index) => {
        const short = (0xa050 + index).toString(16).toUpperCase().padStart(16, '0');
        return {
          instanceId: `0x${short}`,
          instanceIdShort: short,
          value: englishText(status),
          pack: PACK,
          lang: 'English',
          contentHash: sha256(englishText(status)),
          sourceHash: `seed-${status}`,
        };
      }),
    )
    .returning();
  // Creates the vanilla project and its BASE_GAME pack file, as the ingest itself would.
  const assignment = await ensureDefaultWorkspaceAssignment();
  const rows = await seedTranslations(
    TRANSLATION_STATUSES.map((status, index) => {
      const source = sources[index];
      return {
        projectId: assignment.projectId,
        fileId: assignment.fileId,
        sourceId: source.id,
        instanceId: source.instanceId,
        entryKey: source.instanceId,
        entryPack: PACK,
        stringKey: source.instanceId,
        targetLocale: 'Vietnamese',
        dlcTag: PACK,
        sourceScopeKind: 'pack' as const,
        sourceScopeKey: PACK,
        englishText: source.value,
        sourceContentHashAtLastEdit: source.contentHash,
        sourceTextAtLastReview: source.value,
        status,
        vietnameseText: `Bản dịch ${status}`,
        lastEditedBy: SEED_EDITED_BY,
        lastEditedAt: SEED_EDITED_AT,
        updatedAt: SEED_EDITED_AT,
      };
    }),
  );
  return { assignment, sources, rows };
}

type Seeded = Awaited<ReturnType<typeof seedIngestRows>>;
type Row = Seeded['rows'][number];

const changeEnglishSource = (rows: Row[]) =>
  ingestSourceDictionaryPayload(
    rows.map((row) => ({
      instance_id: row.instanceId,
      text: `Changed ${englishText(row.status)}`,
      pack: PACK,
      locale: 'English',
    })),
    { importRunId: SOURCE_RUN_ID },
  );

const ingestDictionary = (rows: Row[]) =>
  ingestTranslationDictionaryPayload(
    rows.map((row) => ({ instance_id: row.instanceId, text: importedText(row.status), pack: PACK, locale: 'Vietnamese' })),
    { importRunId: TARGET_RUN_ID },
  );

const ingestSimple = (rows: Row[]) =>
  ingestSimpleVietnameseTranslations(
    rows.map((row) => ({ Key: row.instanceId, 'Translated Text': importedText(row.status) })),
    { importRunId: TARGET_RUN_ID },
  );

// W2-06: the generic entry, which takes source and target rows in one payload; here Vietnamese rows only.
const ingestCombined = (rows: Row[]) =>
  ingestDictionaryPayload(
    rows.map((row) => ({ instance_id: row.instanceId, text: importedText(row.status), pack: PACK, locale: 'Vietnamese' })),
    { importRunId: TARGET_RUN_ID },
  );

// W2-06: a final merge_mark_missing source upload of one unrelated string in the same pack and locale, so every
// seeded source is missing from it and markMissingDictionarySourcesForRun marks it and its translation.
const markSourcesMissing = () =>
  ingestSourceDictionaryPayload(
    [{ instance_id: '0x000000000000AFFF', text: 'Unrelated English source', pack: PACK, locale: 'English' }],
    { importRunId: SOURCE_RUN_ID, mode: 'merge_mark_missing' },
  );

// Case name -> [English source change first?, ingest path]. markTranslationsStaleForChangedSources runs only from the
// source branch of upsertDictionaryRecords, so the source-change cases call ingestSourceDictionaryPayload first.
const CASES: Record<string, [boolean, (rows: Row[]) => Promise<unknown>]> = {
  dictionary: [false, ingestDictionary],
  dictionaryAfterSourceChange: [true, ingestDictionary],
  simple: [false, ingestSimple],
  simpleAfterSourceChange: [true, ingestSimple],
  combined: [false, ingestCombined],
  sourcesMissing: [false, markSourcesMissing],
};

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

// Stable form for the fixture: the seed time stays, any other time becomes '<now>', seeded ids get names.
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

function changedColumns(before: Record<string, unknown>, after: Record<string, unknown> | undefined) {
  if (!after) return 'deleted';
  const changed = Object.keys(after)
    .filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    .sort();
  return Object.fromEntries(changed.map((key) => [key, after[key]]));
}

// The literal path (same as FIXTURE) lets tests/text-assert-ratchet.test.ts resolve this read as a fixture read.
const fixture = UPDATE ? undefined : JSON.parse(readFileSync('tests/fixtures/dictionary/ingest-protection.expected.json', 'utf8'));
const expected: Record<string, unknown> = fixture?.cases ?? {};
const recorded: Record<string, unknown> = {};

after(() => {
  if (!UPDATE) return;
  // A filtered run would drop the cases that did not run from the fixture.
  const missing = Object.keys(CASES).filter((name) => !(name in recorded));
  if (missing.length) throw new Error(`fixture not written, cases not run: ${missing.join(', ')}`);
  const cases = Object.fromEntries(Object.keys(CASES).map((name) => [name, recorded[name]]));
  writeFileSync(FIXTURE, `${JSON.stringify({ wave: 'W2-05a', cases }, null, 2)}\n`);
});

for (const [name, [sourceChange, ingest]] of Object.entries(CASES)) {
  test(`${name}: every seeded status matches the recorded ingest outcome`, async () => {
    const seeded = await seedIngestRows();
    const ids = new Map<string, string>([
      [seeded.assignment.projectId, '<project>'],
      [seeded.assignment.fileId, '<file>'],
      [SOURCE_RUN_ID, '<source-run>'],
      [TARGET_RUN_ID, '<target-run>'],
    ]);
    seeded.sources.forEach((source, index) => ids.set(source.id, `<source-${TRANSLATION_STATUSES[index]}>`));

    const changedPerStatus = (rows: Row[]) => {
      const byId = new Map(rows.map((row) => [row.id, row]));
      return Object.fromEntries(seeded.rows.map((row) => [row.status, changedColumns(row, byId.get(row.id))]));
    };
    const returns: Record<string, unknown> = {};
    // The stale-mark write on its own: the ingest that follows overwrites it on every non-approved row.
    const sourceStep: Record<string, unknown> = {};
    if (sourceChange) {
      returns.sourceChange = await changeEnglishSource(seeded.rows);
      sourceStep.afterSourceChange = changedPerStatus(await db.select().from(translations).orderBy(asc(translations.id)));
    }
    returns.ingest = await ingest(seeded.rows);

    const after = await db.select().from(translations).orderBy(asc(translations.id));
    const afterById = new Map(after.map((row) => [row.id, row]));
    const seededIds = new Set(seeded.rows.map((row) => row.id));
    recorded[name] = normalize(
      {
        returns,
        ...sourceStep,
        translations: changedPerStatus(after),
        insertedTranslations: after.filter((row) => !seededIds.has(row.id)),
        translationVersions: await db.select().from(translationVersions).orderBy(asc(translationVersions.id)),
        translationSuggestions: await db.select().from(translationSuggestions).orderBy(asc(translationSuggestions.id)),
        auditLog: await db.select().from(auditLog).orderBy(asc(auditLog.id)),
        queuedJobs: await recordQueuedJobs(),
      },
      ids,
    );

    // Today's guard, on every path: an approved row keeps its text and status, and an imported text becomes a suggestion.
    const approved = seeded.rows.find((row) => row.status === 'approved')!;
    assert.equal(afterById.get(approved.id)?.vietnameseText, approved.vietnameseText);
    assert.equal(afterById.get(approved.id)?.status, 'approved');
    if (name !== 'sourcesMissing') {
      assert.equal(afterById.get(approved.id)?.lastTargetImportState, 'candidate_added');
      const suggestions = await db.select().from(translationSuggestions);
      assert.ok(suggestions.some((s) => s.translationId === approved.id && s.suggestedText === importedText('approved')));
    }
    // W2-05b: a human_edited row is protected the same way on every path.
    const humanEdited = seeded.rows.find((row) => row.status === 'human_edited')!;
    assert.deepEqual(
      [afterById.get(humanEdited.id)?.vietnameseText, afterById.get(humanEdited.id)?.status],
      [humanEdited.vietnameseText, 'human_edited'],
    );
    if (!UPDATE) assert.deepEqual(recorded[name], expected[name]);
  });
}
