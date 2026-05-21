import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  buildWikiChunksFromPage,
  buildGameKnowledgeEmbeddingText,
  buildWikiSourceCoverage,
  chooseCanonicalWikiObservation,
  cleanWikitext,
  classifyWikiContext,
  computeWikiChunkContentHash,
  getWikiSourceConfidence,
  getWikiSourceMode,
  shouldMarkWikiRowMissingForSnapshot,
  shouldPreserveExistingWikiRevision,
  shouldResetWikiEmbeddingForChunk,
  upsertWikiChunks,
} from './etl/wiki-knowledge-utils';
import {
  parsePagesFromRevisionsResponse,
  parseRecentChangesResponse,
} from './etl/sync-sims-fandom-api';

const repoRoot = process.cwd();

function sampleWikitext(extra = '') {
  return [
    'The Sims 4 article body has enough clean prose to become a knowledge chunk for translation context.',
    'It mentions Simoleons, careers, worlds, packs, relationships, and gameplay details.',
    '[[Category:The Sims 4]]',
    extra,
  ].join('\n\n');
}

function testRecentChangesParsing() {
  const parsed = parseRecentChangesResponse({
    continue: { rccontinue: '20260516000100|123', continue: '-||' },
    query: {
      recentchanges: [
        { ns: 0, title: 'Trait', pageid: 10, revid: 100, timestamp: '2026-05-16T00:00:00Z' },
        { ns: 0, title: 'Trait', pageid: 10, revid: 101, timestamp: '2026-05-16T00:01:00Z' },
        { ns: 1, title: 'Talk:Trait', pageid: 11, revid: 102, timestamp: '2026-05-16T00:02:00Z' },
        { ns: 0, title: 'World', revid: 103, timestamp: '2026-05-16T00:03:00Z' },
      ],
    },
  });

  assert.equal(parsed.pages.length, 2);
  assert.deepEqual(parsed.pages.map((page) => page.title), ['Trait', 'World']);
  assert.deepEqual(parsed.continuation, { rccontinue: '20260516000100|123', continue: '-||' });

  const fanonParsed = parseRecentChangesResponse({
    query: {
      recentchanges: [
        { ns: 112, title: 'Fanon:Dolores Sykes', pageid: 1121, revid: 1234568, timestamp: '2026-05-21T17:54:00Z' },
        { ns: 0, title: 'Leaf (MySims)', pageid: 1122, revid: 1234567, timestamp: '2026-05-21T17:34:50Z' },
      ],
    },
  }, { allowedNamespace: 112 });
  assert.deepEqual(fanonParsed.pages.map((page) => page.title), ['Fanon:Dolores Sykes']);
}

function testRevisionParsing() {
  const parsed = parsePagesFromRevisionsResponse({
    continue: { rvcontinue: 'abc', continue: '-||' },
    query: {
      pages: [
        {
          pageid: 20,
          ns: 0,
          title: 'Odd job',
          revisions: [
            {
              revid: 200,
              timestamp: '2026-05-16T01:00:00Z',
              sha1: 'abc123',
              slots: { main: { content: sampleWikitext() } },
            },
          ],
        },
        { pageid: 21, ns: 0, title: 'Missing page', missing: true },
        { pageid: 22, ns: 0, title: 'Redirect page', redirect: true, revisions: [{ content: '#REDIRECT [[Odd job]]' }] },
        { pageid: 23, ns: 0, title: 'Empty revision', revisions: [{}] },
        { pageid: 24, ns: 2, title: 'User:Ignored', revisions: [{ content: sampleWikitext() }] },
      ],
    },
  });

  assert.equal(parsed.pages.length, 1);
  assert.equal(parsed.pages[0].title, 'Odd job');
  assert.equal(parsed.pages[0].metadata?.revisionId, 200);
  assert.equal(parsed.pages[0].metadata?.revisionSha1, 'abc123');
  assert.deepEqual(parsed.continuation, { rvcontinue: 'abc', continue: '-||' });

  const fanonParsed = parsePagesFromRevisionsResponse({
    query: {
      pages: [
        {
          pageid: 1121,
          ns: 112,
          title: 'Fanon:Dolores Sykes',
          revisions: [{ revid: 1234568, timestamp: '2026-05-21T17:54:00Z', content: sampleWikitext() }],
        },
      ],
    },
  }, { allowedNamespace: 112 });
  assert.equal(fanonParsed.pages.length, 1);
  assert.equal(fanonParsed.pages[0].title, 'Fanon:Dolores Sykes');
}

function testContextProviderClassificationAndCleaning() {
  const simText = [
    '{{Infobox sim}}',
    'Bella Goth is a pre-made Sim in The Sims 4 with a household and family story.',
    '<ref>Remove this citation.</ref>',
    '[[File:Bella.png|thumb]]',
    '[[Category:Sims in The Sims 4]]',
  ].join('\n');
  const worldText = [
    'Sulani is a residential world shipped with The Sims 4: Island Living.',
    '[[Category:Worlds in The Sims 4]]',
  ].join('\n');
  const loreText = [
    'SimNation has a long history and lore across The Sims universe.',
    '[[Category:Lore]]',
  ].join('\n');
  const lowValueText = [
    '==Overview==',
    'The article keeps useful prose for a gameplay mechanic.',
    '==Gallery==',
    'Sims Emotions English.png',
    '==References==',
    '<ref>Remove this citation.</ref>',
    'fr:Emotion',
    '{| class="wikitable"',
    '|-',
    '| table junk',
    '|}',
  ].join('\n');

  assert.equal(cleanWikitext('#REDIRECT [[Bella Goth]]'), '');
  assert.doesNotMatch(cleanWikitext(simText), /ref|File:|Category:/i);
  assert.match(cleanWikitext(lowValueText), /useful prose/);
  assert.doesNotMatch(cleanWikitext(lowValueText), /Sims Emotions English\.png|References|fr:Emotion|table junk/i);
  assert.equal(
    classifyWikiContext({
      title: 'Bella Goth',
      rawWikitext: simText,
      cleanText: cleanWikitext(simText),
      categories: ['Sims in The Sims 4'],
    }).contextKind,
    'character'
  );
  assert.equal(
    classifyWikiContext({
      title: 'Sulani',
      rawWikitext: worldText,
      cleanText: cleanWikitext(worldText),
      categories: ['Worlds in The Sims 4'],
    }).contextKind,
    'world'
  );
  assert.equal(
    classifyWikiContext({
      title: 'SimNation',
      rawWikitext: loreText,
      cleanText: cleanWikitext(loreText),
      categories: ['Lore'],
    }).contextKind,
    'lore'
  );
  assert.equal(
    classifyWikiContext({
      title: 'Emotion',
      rawWikitext: [
        "Emotions are an important gameplay feature introduced in The Sims 4.",
        '[[Category:Emotions]]',
        '[[Category:The Sims 4]]',
        '[[Category:Simology]]',
      ].join('\n'),
      cleanText: 'Emotions are an important gameplay feature introduced in The Sims 4.',
      categories: ['Emotions', 'The Sims 4', 'Simology'],
    }).contextKind,
    'gameplay'
  );
  const patchClassification = classifyWikiContext({
    title: 'The Sims 4/Patch 201',
    rawWikitext: 'The 201st update for The Sims 4 was released in May 2026. [[Category:Patches and updates for The Sims 4]]',
    cleanText: 'The 201st update for The Sims 4 was released in May 2026.',
    categories: ['Patches and updates for The Sims 4'],
  });
  assert.equal(patchClassification.contextKind, 'gameplay');
  assert.ok(patchClassification.contextTags.includes('update'));
  assert.equal(
    classifyWikiContext({
      title: 'Perk (disambiguation)',
      rawWikitext: 'Perk may refer to multiple gameplay systems.',
      cleanText: 'Perk may refer to multiple gameplay systems.',
      categories: [],
    }).contextKind,
    'unknown'
  );
  assert.match(
    buildGameKnowledgeEmbeddingText({
      title: 'Bella Goth',
      sourceType: 'wiki',
      summary: 'Bella Goth is a pre-made Sim.',
      contextKind: 'character',
      contextTags: ['character', 'sim'],
      wikiCategories: ['Sims in The Sims 4'],
    }),
    /Context kind: character[\s\S]*Context tags: character, sim[\s\S]*Sims in The Sims 4/
  );
}

function testFanonNamespaceAndInfoboxExtraction() {
  const fanonWikitext = [
    '{{Sim',
    '|game = [[The Sims 4]]',
    '|age = Adult',
    '|traits = [[Romantically Reserved]], [[Paranoid]]',
    '|family = [[Sykes family]]',
    '|caption = Dolores panics over every little mistake.',
    '}}',
    'Dolores Sykes is a custom adult Sim from the Adventures of the OGs project.',
    '==Gallery==',
    'File:DoloresS4.png',
    '==References==',
    '<ref>junk</ref>',
    '[[Category:Fanon created and owned by IFanon]]',
    '[[Category:Sims (fanon)]]',
  ].join('\n');

  assert.equal(buildWikiChunksFromPage({ title: 'Fanon:Dolores Sykes', ns: 112, text: fanonWikitext }).length, 0);

  const chunks = buildWikiChunksFromPage(
    { title: 'Fanon:Dolores Sykes', ns: 112, text: fanonWikitext },
    { allowedNamespaces: [112] }
  );
  assert.ok(chunks.length > 0);
  assert.match(chunks[0].summary, /Infobox facts: Game: The Sims 4; Age: Adult/);
  assert.match(chunks[0].summary, /Traits:/);
  assert.doesNotMatch(chunks[0].summary, /Gallery|References|DoloresS4\.png|<ref>/i);
  assert.ok(chunks[0].contextTags.includes('fanon'));
  assert.ok(chunks[0].contextTags.includes('namespace_112'));
}

function testChunkMetadataAndHashStability() {
  const first = buildWikiChunksFromPage({
    title: 'Odd Jobs',
    ns: 0,
    text: sampleWikitext(),
    metadata: {
      pageId: 30,
      revisionId: 300,
      revisionTimestamp: '2026-05-16T02:00:00Z',
      revisionSha1: 'sha-one',
    },
  });
  const second = buildWikiChunksFromPage({
    title: 'Odd Jobs',
    ns: 0,
    text: sampleWikitext(),
    metadata: {
      pageId: 30,
      revisionId: 301,
      revisionTimestamp: '2026-05-16T03:00:00Z',
      revisionSha1: 'sha-two',
    },
  });
  const changed = buildWikiChunksFromPage({
    title: 'Odd Jobs',
    ns: 0,
    text: sampleWikitext('A real content change should invalidate embeddings.'),
    metadata: {
      pageId: 30,
      revisionId: 302,
      revisionTimestamp: '2026-05-16T04:00:00Z',
      revisionSha1: 'sha-three',
    },
  });

  assert.ok(first.length > 0);
  assert.equal(first[0].sourceUrl, 'https://sims.fandom.com/wiki/Odd_Jobs');
  assert.equal(first[0].wikiPageId, 30);
  assert.equal(first[0].wikiRevisionId, 300);
  assert.equal(first[0].wikiRevisionSha1, 'sha-one');
  assert.ok(first[0].wikiCategories.includes('The Sims 4'));
  assert.equal(first[0].contextKind, 'gameplay');
  assert.ok(first[0].contextTags.includes('gameplay'));
  assert.equal(first[0].contentHash, second[0].contentHash);
  assert.notEqual(first[0].contentHash, changed[0].contentHash);

  assert.equal(
    computeWikiChunkContentHash({
      title: first[0].title,
      summary: first[0].summary,
      wikiCategories: first[0].wikiCategories,
      contextKind: first[0].contextKind,
      contextTags: first[0].contextTags,
      chunkIndex: first[0].chunkIndex,
      totalChunks: first[0].totalChunks,
    }),
    first[0].contentHash
  );
}

function testLocalDumpDoesNotDowngradeNewerApiRows() {
  assert.equal(
    shouldPreserveExistingWikiRevision({
      sourceLabel: 'local_xml_dump',
      existingRevisionTimestamp: '2026-05-16T10:00:00Z',
      incomingRevisionTimestamp: '2026-04-19T10:00:00Z',
    }),
    true
  );
  assert.equal(
    shouldPreserveExistingWikiRevision({
      sourceLabel: 'sims_fandom_api',
      existingRevisionTimestamp: '2026-05-16T10:00:00Z',
      incomingRevisionTimestamp: '2026-04-19T10:00:00Z',
    }),
    false
  );
  assert.equal(
    shouldMarkWikiRowMissingForSnapshot({
      sourceLabel: 'local_xml_dump',
      existingRevisionTimestamp: '2026-05-16T10:00:00Z',
      snapshotCutoff: '2026-04-20T00:00:00Z',
    }),
    false
  );
  assert.equal(
    shouldMarkWikiRowMissingForSnapshot({
      sourceLabel: 'local_xml_dump',
      existingRevisionTimestamp: '2026-04-18T10:00:00Z',
      snapshotCutoff: '2026-04-20T00:00:00Z',
    }),
    true
  );
}

function testEmbeddingResetUsesEmbeddingTextNotImportMetadata() {
  const existing = {
    title: 'Odd Jobs',
    summary: 'Odd Jobs are short tasks in The Sims 4.',
    sourceType: 'wiki',
    contextKind: 'gameplay',
    contextTags: ['gameplay'],
    wikiCategories: ['The Sims 4'],
  };
  const sameEmbeddingText = {
    title: 'Odd Jobs',
    summary: 'Odd Jobs are short tasks in The Sims 4.',
    contextKind: 'gameplay',
    contextTags: ['gameplay'],
    wikiCategories: ['The Sims 4'],
  };
  const changedSummary = {
    ...sameEmbeddingText,
    summary: 'Odd Jobs are short tasks in The Sims 4 with updated gameplay details.',
  };

  assert.equal(shouldResetWikiEmbeddingForChunk({ existing, next: sameEmbeddingText }), false);
  assert.equal(shouldResetWikiEmbeddingForChunk({ existing, next: changedSummary }), true);
}

function testSourceLedgerCanonicalSelection() {
  const dumpObservation = {
    sourceKey: 'wiki:Goth family',
    chunkIndex: 0,
    totalChunks: 1,
    sourceLabel: 'local_xml_dump',
    sourceMode: 'dump',
    coverageState: 'observed',
    title: 'Goth family',
    summary: 'Dump fallback text.',
    contentHash: 'dump-hash',
    wikiRevisionId: 10,
    wikiRevisionTimestamp: '2026-04-20T00:00:00Z',
    importRunId: 'dump-run',
    observedAt: '2026-05-17T01:00:00Z',
  };
  const apiObservation = {
    ...dumpObservation,
    sourceLabel: 'sims_fandom_api',
    sourceMode: 'api_full',
    summary: 'Newer API text.',
    contentHash: 'api-hash',
    wikiRevisionId: 20,
    wikiRevisionTimestamp: '2026-05-16T00:00:00Z',
    importRunId: 'api-run',
  };
  const apiAbsentObservation = {
    ...apiObservation,
    coverageState: 'absent_in_complete_source',
  };

  const apiCanonical = chooseCanonicalWikiObservation([dumpObservation, apiObservation]);
  assert.equal(apiCanonical?.sourceLabel, 'sims_fandom_api');
  assert.equal(
    getWikiSourceConfidence({ canonical: apiCanonical, observations: [dumpObservation, apiObservation] }),
    'api_current'
  );

  const fallbackCanonical = chooseCanonicalWikiObservation([dumpObservation, apiAbsentObservation]);
  assert.equal(fallbackCanonical?.sourceLabel, 'local_xml_dump');
  assert.equal(
    getWikiSourceConfidence({
      canonical: fallbackCanonical,
      observations: [dumpObservation, apiAbsentObservation],
    }),
    'api_missing_preserved'
  );
  assert.deepEqual(
    buildWikiSourceCoverage({
      canonical: fallbackCanonical,
      observations: [dumpObservation, apiAbsentObservation],
      sourceConfidence: 'api_missing_preserved',
    }).canonical,
    {
      sourceLabel: 'local_xml_dump',
      sourceMode: 'dump',
      sourceConfidence: 'api_missing_preserved',
    }
  );
  assert.equal(
    getWikiSourceMode({
      sourceLabel: 'sims_fandom_api',
      importMode: 'delta_merge',
      summary: { apiMode: 'delta' },
    }),
    'api_delta'
  );
  const fanonObservation = {
    ...apiObservation,
    sourceLabel: 'sims_fandom_api_fanon',
    sourceMode: 'api_delta',
  };
  assert.equal(chooseCanonicalWikiObservation([fanonObservation])?.sourceLabel, 'sims_fandom_api_fanon');
  assert.equal(
    getWikiSourceConfidence({ canonical: fanonObservation, observations: [fanonObservation] }),
    'fanon_reference'
  );
  assert.equal(
    getWikiSourceMode({
      sourceLabel: 'sims_fandom_api_fanon',
      importMode: 'delta_merge',
      summary: { apiMode: 'delta' },
    }),
    'api_delta'
  );
}

async function testDryRunModesDoNotMutate() {
  const chunks = buildWikiChunksFromPage({
    title: 'Delta safety',
    ns: 0,
    text: sampleWikitext(),
    metadata: { pageId: 40, revisionId: 400 },
  });

  const deltaResult = await upsertWikiChunks(chunks, {
    mode: 'delta_merge',
    dryRun: true,
    sourceLabel: 'test',
  });
  const fullResult = await upsertWikiChunks(chunks, {
    mode: 'full_snapshot',
    dryRun: true,
    sourceLabel: 'test',
  });

  assert.equal(deltaResult.importRunId, null);
  assert.equal(deltaResult.missingCount, 0);
  assert.equal(deltaResult.skippedOlderCount, 0);
  assert.equal(deltaResult.embeddingsResetCount, 0);
  assert.equal(deltaResult.pendingEmbeddingCount, 0);
  assert.equal(fullResult.importRunId, null);
  assert.equal(fullResult.missingCount, 0);
  assert.equal(fullResult.skippedOlderCount, 0);
  assert.equal(fullResult.embeddingsResetCount, 0);
  assert.equal(fullResult.pendingEmbeddingCount, 0);
}

function testMissingAndEmbeddingGuardsAreModeGated() {
  const source = fs.readFileSync(
    path.join(repoRoot, 'scripts/etl/wiki-knowledge-utils.ts'),
    'utf8'
  );

  assert.match(source, /const shouldMarkMissing =[\s\S]*options\.mode === 'full_snapshot'[\s\S]*options\.allowMarkMissing !== false/);
  assert.match(source, /if \(shouldMarkMissing\) \{[\s\S]*absentObservations/);
  assert.doesNotMatch(source, /options\.mode === 'delta_merge'[\s\S]{0,250}absentObservations/);
  assert.match(source, /shouldPreserveExistingWikiRevision/);
  assert.match(source, /sourceLabel: options\.sourceLabel/);
  assert.match(source, /localSnapshotCutoff/);
  assert.match(source, /gameKnowledgeSourceObservations/);
  assert.match(source, /source_observation_ledger/);
  assert.match(source, /absent_in_complete_source/);
  assert.match(source, /resolveCanonicalWikiChunk/);
  assert.match(source, /api_missing_preserved/);
  assert.match(source, /skippedOlderCount/);
  assert.match(source, /embeddingsResetCount/);
  assert.match(source, /pendingEmbeddingCount/);
  assert.match(source, /pendingVectorRefresh: pendingEmbeddingCount > 0/);
  assert.match(source, /shouldResetWikiEmbeddingForChunk/);
}

async function main() {
  testRecentChangesParsing();
  testRevisionParsing();
  testContextProviderClassificationAndCleaning();
  testFanonNamespaceAndInfoboxExtraction();
  testChunkMetadataAndHashStability();
  testLocalDumpDoesNotDowngradeNewerApiRows();
  testEmbeddingResetUsesEmbeddingTextNotImportMetadata();
  testSourceLedgerCanonicalSelection();
  await testDryRunModesDoNotMutate();
  testMissingAndEmbeddingGuardsAreModeGated();

  console.log('Wiki delta sync regression tests passed.');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
