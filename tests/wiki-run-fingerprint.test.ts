// W6-11a: pins the output of both wiki run fingerprint and bucket builders as they were before the move into
// `domain/knowledge/wiki-run-fingerprint.ts` (list route copy and archive service copy). W6-11b changes the
// fingerprint on purpose; these cases show the old outputs it starts from.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getArchiveWikiRunBucket,
  getArchiveWikiRunFingerprint,
  getWikiRunBucket,
  getWikiRunFingerprint,
  type WikiRunRow,
} from '../domain/knowledge/wiki-run-fingerprint';

type Case = {
  name: string;
  processedCount: number;
  summary: Record<string, unknown>;
  list: string;
  archive: string;
  listBucket: string;
  archiveBucket: string;
};

const cases: Case[] = [
  {
    name: 'fanon API delta with every field',
    processedCount: 41,
    summary: {
      sourceLabel: 'sims_fandom_api_fanon',
      apiMode: 'delta',
      pageCount: 12,
      chunkCount: 40,
      maxRevisionId: 999,
      maxRevisionTimestamp: '2026-12-01T00:00:00Z',
    },
    list: 'sims_fandom_api_fanon|delta|fanon|12|40|999|2026-12-01T00:00:00Z',
    archive: 'sims_fandom_api_fanon|delta|12|40|999|2026-12-01T00:00:00Z',
    listBucket: 'api_delta',
    archiveBucket: 'unknown',
  },
  {
    name: 'empty summary falls back to processedCount',
    processedCount: 7,
    summary: {},
    list: 'unknown_source|local|unknown|n/a|7|n/a|n/a',
    archive: 'unknown_source|local|n/a|7|n/a|n/a',
    listBucket: 'unknown',
    archiveBucket: 'unknown',
  },
  {
    name: 'local dump with an empty apiMode and dumpTimestamp',
    processedCount: 3,
    summary: {
      sourceLabel: 'local_xml_dump',
      apiMode: '',
      namespaceScope: 'main',
      pageCount: 5,
      dumpTimestamp: '2026-11-30',
    },
    list: 'local_xml_dump||main|5|3|n/a|2026-11-30',
    archive: 'local_xml_dump|local|5|3|n/a|2026-11-30',
    listBucket: 'local_dump',
    archiveBucket: 'local_dump',
  },
  {
    name: 'main API full with non-numeric counts',
    processedCount: 9,
    summary: { sourceLabel: 'sims_fandom_api', apiMode: 'full', pageCount: '12', chunkCount: Number.NaN },
    list: 'sims_fandom_api|full|main|n/a|9|n/a|n/a',
    archive: 'sims_fandom_api|full|n/a|9|n/a|n/a',
    listBucket: 'api_full',
    archiveBucket: 'api_full',
  },
];

function row(processedCount: number, summary: unknown): WikiRunRow {
  return { id: 'run-1', processedCount, pendingVectorRefresh: false, summary, createdAt: new Date(0) };
}

for (const c of cases) {
  test(`wiki run builders: ${c.name}`, () => {
    const input = { processedCount: c.processedCount, summary: c.summary };
    assert.equal(getWikiRunFingerprint(input), c.list);
    assert.equal(getArchiveWikiRunFingerprint(input), c.archive);
    assert.equal(getWikiRunBucket(c.summary), c.listBucket);
    assert.equal(getArchiveWikiRunBucket(row(c.processedCount, c.summary)), c.archiveBucket);
  });
}

test('archive bucket reads a non-object summary as empty', () => {
  assert.equal(getArchiveWikiRunBucket(row(1, null)), 'unknown');
  assert.equal(getArchiveWikiRunBucket(row(1, ['sims_fandom_api'])), 'unknown');
});
