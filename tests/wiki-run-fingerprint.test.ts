// W6-11a pinned both wiki run fingerprint builders (list route copy and archive service copy); W6-11b replaced them
// with one that includes `namespaceScope`. `oldList` and `oldArchive` are the outputs pinned by W6-11a.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getArchiveWikiRunBucket,
  getWikiRunBucket,
  getWikiRunFingerprint,
  type WikiRunRow,
} from '../domain/knowledge/wiki-run-fingerprint';

type Case = {
  name: string;
  processedCount: number;
  summary: Record<string, unknown>;
  oldList: string;
  oldArchive: string;
  /** Set only where the shared fingerprint differs from `oldList` (blank strings now count as missing). */
  now?: string;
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
    oldList: 'sims_fandom_api_fanon|delta|fanon|12|40|999|2026-12-01T00:00:00Z',
    oldArchive: 'sims_fandom_api_fanon|delta|12|40|999|2026-12-01T00:00:00Z',
    listBucket: 'api_delta',
    archiveBucket: 'unknown',
  },
  {
    name: 'empty summary falls back to processedCount',
    processedCount: 7,
    summary: {},
    oldList: 'unknown_source|local|unknown|n/a|7|n/a|n/a',
    oldArchive: 'unknown_source|local|n/a|7|n/a|n/a',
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
    oldList: 'local_xml_dump||main|5|3|n/a|2026-11-30',
    oldArchive: 'local_xml_dump|local|5|3|n/a|2026-11-30',
    now: 'local_xml_dump|local|main|5|3|n/a|2026-11-30',
    listBucket: 'local_dump',
    archiveBucket: 'local_dump',
  },
  {
    name: 'main API full with non-numeric counts',
    processedCount: 9,
    summary: { sourceLabel: 'sims_fandom_api', apiMode: 'full', pageCount: '12', chunkCount: Number.NaN },
    oldList: 'sims_fandom_api|full|main|n/a|9|n/a|n/a',
    oldArchive: 'sims_fandom_api|full|n/a|9|n/a|n/a',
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
    const fingerprint = getWikiRunFingerprint(input);
    assert.equal(fingerprint, c.now ?? c.oldList);
    // The archive service only gained the namespaceScope part (index 2): its duplicate groups can split, never merge.
    assert.equal(fingerprint.split('|').filter((_, index) => index !== 2).join('|'), c.oldArchive);
    assert.equal(getWikiRunBucket(c.summary), c.listBucket);
    assert.equal(getArchiveWikiRunBucket(row(c.processedCount, c.summary)), c.archiveBucket);
  });
}

test('runs that differ only in namespaceScope are no longer duplicates', () => {
  const summary = { sourceLabel: 'custom_label', apiMode: 'full', pageCount: 5, chunkCount: 8, maxRevisionId: 9 };
  // Old archive output for both runs: 'custom_label|full|5|8|9|n/a'.
  assert.equal(
    getWikiRunFingerprint({ processedCount: 8, summary: { ...summary, namespaceScope: 'main' } }),
    'custom_label|full|main|5|8|9|n/a',
  );
  assert.equal(
    getWikiRunFingerprint({ processedCount: 8, summary: { ...summary, namespaceScope: 'fanon' } }),
    'custom_label|full|fanon|5|8|9|n/a',
  );
});

test('blank strings fall back like missing ones', () => {
  assert.equal(
    getWikiRunFingerprint({
      processedCount: 3,
      summary: { sourceLabel: 'sims_fandom_api', namespaceScope: ' ', maxRevisionTimestamp: '', dumpTimestamp: '2026-11-30' },
    }),
    'sims_fandom_api|local|main|n/a|3|n/a|2026-11-30',
  );
});

test('archive bucket reads a non-object summary as empty', () => {
  assert.equal(getArchiveWikiRunBucket(row(1, null)), 'unknown');
  assert.equal(getArchiveWikiRunBucket(row(1, ['sims_fandom_api'])), 'unknown');
});
