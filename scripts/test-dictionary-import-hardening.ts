import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { readModuleSource } from '../tests/_lib/module-source';
import Papa from 'papaparse';
import {
  buildDictionaryValidationSummary,
  getDictionarySnapshotModeErrors,
  orderDictionarySourceFiles,
} from '../lib/dictionary-import-validation';
import { normalizeLocaleName } from '../lib/sims-reference';

process.env.SKIP_ENV_VALIDATION = '1';

type NamedFile = { name: string };

function csvEscape(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function parseExtractorCsv(csv: string): Record<string, string>[] {
  const parsed = Papa.parse<Record<string, string>>(csv, {
    header: true,
    skipEmptyLines: 'greedy',
  });

  assert.deepEqual(parsed.errors, []);
  return parsed.data;
}

async function suppressExpectedApiError<T>(callback: () => Promise<T>): Promise<T> {
  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    return await callback();
  } finally {
    console.error = originalConsoleError;
  }
}

async function main() {
  const {
    buildDictionarySourceSnapshotPreviewResult,
    parseSimpleVietnameseRows,
    parseDictionaryUploadPayload,
    shouldMarkMissingSources,
  } = await import('../services/dictionary.service');

  const removedDictionaryIngestRoute = ['app', 'api', 'dictionary', 'ingest', 'route.ts'].join('/');
  assert.equal(existsSync(removedDictionaryIngestRoute), false);
  const sourceImportRunSchema = readModuleSource('db/schema/sourceImportRuns.ts');
  const uploadHardeningMigration = readFileSync('db/migrations/0028_upload_upsert_knowledge_hardening.sql', 'utf8');
  const uploadHardeningSnapshot = readFileSync('db/migrations/meta/0028_snapshot.json', 'utf8');
  const uploadCenterSource = readModuleSource('components/UploadCenterPage.tsx');
  const workspaceServiceSource = readModuleSource('services/workspace.service.ts');
  assert.match(sourceImportRunSchema, /mode:\s*text\('mode'\)\.default\('merge'\)\.notNull\(\)/);
  assert.match(uploadHardeningMigration, /ALTER TABLE "source_import_runs"\s+ALTER COLUMN "mode" SET DEFAULT 'merge';/);
  assert.match(uploadHardeningSnapshot, /"public\.source_import_runs"[\s\S]*"mode"[\s\S]*"default": "'merge'"/);
  assert.match(uploadCenterSource, /snapshotMissingAcknowledged/);
  assert.match(uploadCenterSource, /fullSnapshotUploadReady/);
  assert.match(uploadCenterSource, /buildSnapshotPreviewScopes/);
  assert.match(uploadCenterSource, /const CHUNK_SIZE = 1000/);
  assert.match(uploadCenterSource, /const MAX_CHUNK_UPLOAD_ATTEMPTS = 4/);
  assert.match(uploadCenterSource, /Đang thử lại lần/);
  assert.match(uploadCenterSource, /Bản ghi đã xử lý/);
  assert.match(uploadCenterSource, /Chẩn đoán lượt nhập/);
  assert.match(uploadCenterSource, /CSV mồ côi/);
  assert.match(uploadCenterSource, /CSV được giữ/);
  assert.match(uploadCenterSource, /CSV biến thể/);
  assert.match(uploadCenterSource, /Chẩn đoán gộp bản dịch/);
  assert.match(uploadCenterSource, /đã duyệt được giữ/);
  assert.doesNotMatch(workspaceServiceSource, /case when \$\{lot51StringSources\.pack\} = 'BASE_GAME'/);
  assert.match(workspaceServiceSource, /gt\(lot51StringSources\.pack, cursor\.pack\)/);
  assert.equal(normalizeLocaleName('CHT_CN'), 'ChineseTraditional');

  const rawSourceText = [
    '  <font color="#1E81E6"><b>Text</b></font>',
    '{0.SimFirstName} said "{1.String}", with commas, tabs\tand spaces',
    'line one\r\nline two',
    '\u4e2d\u6587 \u65e5\u672c\u8a9e \ud55c\uad6d\uc5b4 \u041a\u0438\u0440\u0438\u043b\u043b\u0438\u0446\u0430 Ti\u1ebfng Vi\u1ec7t  ',
    '中文 日本語 한국어 Кириллица Tiếng Việt  ',
  ].join('\n');
  const encodedTags = 'Keep &lt;b&gt;encoded&lt;/b&gt; text raw';
  const csv = [
    'Key,Pack,Locale,Source Text',
    `0xABC,Base Game,English,${csvEscape(rawSourceText)}`,
    `0xABD,Base Game,English,${csvEscape(encodedTags)}`,
  ].join('\r\n');
  const rows = parseExtractorCsv(csv);

  assert.equal(rows[0]['Source Text'], rawSourceText);
  assert.equal(rows[1]['Source Text'], encodedTags);

  const payload = rows.map((row) => ({
    instanceId: row.Key.trim(),
    pack: row.Pack.trim(),
    locale: row.Locale.trim(),
    value: row['Source Text'],
  }));
  assert.equal(payload[0].value, rawSourceText);
  assert.equal(payload[1].value, encodedTags);

  const parsedUpload = parseDictionaryUploadPayload(payload);
  assert.equal(parsedUpload.invalidCount, 0);
  assert.equal(parsedUpload.records[0].value, rawSourceText);
  assert.equal(parsedUpload.records[1].value, encodedTags);

  const parsedVietnamese = parseSimpleVietnameseRows([
    { Key: '0xABC', 'Translated Text': 'Xin chao &lt;b&gt;Sim&lt;/b&gt;' },
    { Key: 'ABC', 'Translated Text': 'Xin chao <b>Sim</b>' },
    { Key: '0xABC', 'Translated Text': 'Ban dich khac' },
    { Key: '0xDEF', 'Translated Text': 'Dong rieng' },
    { Key: '', 'Translated Text': 'Thieu key' },
  ]);
  assert.equal(parsedVietnamese.receivedCount, 5);
  assert.equal(parsedVietnamese.invalidCount, 1);
  assert.equal(parsedVietnamese.records.length, 3);
  assert.equal(parsedVietnamese.exactDuplicateSkippedCount, 1);
  assert.equal(parsedVietnamese.keysWithVariantCount, 1);
  assert.equal(parsedVietnamese.variantRecordCount, 2);
  assert.deepEqual(
    parsedVietnamese.records
      .filter((record) => record.instanceId === '0xABC')
      .map((record) => record.text),
    ['Xin chao <b>Sim</b>', 'Ban dich khac']
  );
  assert.equal(parsedVietnamese.variantSamples[0]?.instanceId, '0xABC');
  assert.equal(parsedVietnamese.variantSamples[0]?.variantCount, 2);
  const manyVariantRows = Array.from({ length: 25 }, (_, index) => ({
    Key: `0x${(0x1000 + index).toString(16).toUpperCase()}`,
    'Translated Text': 'A',
  })).flatMap((row, index) => [
    row,
    { ...row, 'Translated Text': `B ${index}` },
  ]);
  const manyVariants = parseSimpleVietnameseRows(manyVariantRows);
  assert.equal(manyVariants.keysWithVariantCount, 25);
  assert.equal(manyVariants.variantSamples.length, 20);

  const ordered = orderDictionarySourceFiles<NamedFile>([
    { name: 'Dictionary_Import_part_003_of_003.csv' },
    { name: 'Dictionary_Import_part_001_of_003.csv' },
    { name: 'Dictionary_Import_part_002_of_003.csv' },
  ]);
  assert.deepEqual(ordered.blockingErrors, []);
  assert.equal(ordered.shape, 'multipart');
  assert.deepEqual(
    ordered.files.map((file) => file.name),
    [
      'Dictionary_Import_part_001_of_003.csv',
      'Dictionary_Import_part_002_of_003.csv',
      'Dictionary_Import_part_003_of_003.csv',
    ]
  );

  const missingPart = orderDictionarySourceFiles<NamedFile>([
    { name: 'Dictionary_Import_part_001_of_003.csv' },
    { name: 'Dictionary_Import_part_003_of_003.csv' },
  ]);
  assert.match(missingPart.blockingErrors.join(' '), /Missing multipart file for part 2 of 3/);

  const duplicatePart = orderDictionarySourceFiles<NamedFile>([
    { name: 'Dictionary_Import_part_001_of_002.csv' },
    { name: 'Dictionary_Import_part_001_of_002.csv' },
  ]);
  assert.match(duplicatePart.blockingErrors.join(' '), /Duplicate multipart file for part 1/);

  const summary = buildDictionaryValidationSummary([
    { Key: '0xABC', Pack: 'Base Game', Locale: 'English', 'Source Text': rawSourceText },
    { Key: '0xABC', Pack: 'Base Game', Locale: 'English', 'Source Text': '<i>{1.String}</i>' },
    { Key: '0xBAD', Pack: 'Definitely Unknown Pack', Locale: 'Klingon', 'Source Text': 'plain' },
  ]);
  assert.equal(summary.duplicateNaturalKeyCount, 1);
  assert.equal(summary.multilineCount, 1);
  assert.equal(summary.taggedTextCount, 2);
  assert.equal(summary.variableTokenCount, 2);
  assert.deepEqual(summary.blockingErrors, []);
  assert.deepEqual(summary.unknownPacks, ['Definitely Unknown Pack']);
  assert.deepEqual(summary.unknownLocales, ['Klingon']);

  const blankLocalizedRows = [
    'Czech',
    'ChineseSimplified',
    'CHT_CN',
    'Danish',
    'Dutch',
    'English',
    'Finnish',
    'French',
    'German',
    'Italian',
    'Japanese',
    'Korean',
    'Norwegian',
    'Polish',
    'Portuguese',
    'Russian',
    'Spanish',
    'Swedish',
  ].map((locale) => ({
    Key: '0x001DDC95',
    Pack: 'EP07',
    Locale: locale,
    'Source Text': locale === 'English' ? 'Odd Jobs Picker (Debug)' : '',
  }));
  const blankLocalizedSummary = buildDictionaryValidationSummary(blankLocalizedRows);
  assert.equal(blankLocalizedSummary.totalRows, 18);
  assert.equal(blankLocalizedSummary.importableTextCount, 1);
  assert.equal(blankLocalizedSummary.missingTextCount, 17);
  assert.deepEqual(blankLocalizedSummary.blockingErrors, []);
  assert.deepEqual(blankLocalizedSummary.unknownLocales, []);
  assert.match(blankLocalizedSummary.warnings.join(' '), /17 blank Source Text row\(s\) will be skipped/);

  const allBlankSummary = buildDictionaryValidationSummary([
    { Key: '0x001DDC95', Pack: 'EP07', Locale: 'Czech', 'Source Text': '' },
  ]);
  assert.equal(allBlankSummary.importableTextCount, 0);
  assert.match(allBlankSummary.blockingErrors.join(' '), /No importable Source Text rows found/);

  assert.equal(shouldMarkMissingSources({}), false);
  assert.equal(shouldMarkMissingSources({ mode: 'merge' }), false);
  assert.equal(shouldMarkMissingSources({ mode: 'merge_mark_missing' }), true);
  assert.equal(
    shouldMarkMissingSources({ mode: 'merge_mark_missing', chunkIndex: 1, totalChunks: 2, importRunId: 'run' }),
    false
  );
  assert.equal(
    shouldMarkMissingSources({ mode: 'merge_mark_missing', chunkIndex: 2, totalChunks: 2, importRunId: 'run' }),
    true
  );
  assert.equal(
    shouldMarkMissingSources({ mode: 'merge_mark_missing', chunkIndex: 2, totalChunks: 2 }),
    false
  );

  assert.match(
    getDictionarySnapshotModeErrors({ mode: 'merge_mark_missing' }).join(' '),
    /Full snapshot metadata is required/
  );
  assert.match(
    getDictionarySnapshotModeErrors({
      mode: 'merge_mark_missing',
      importRunId: 'run',
      chunkIndex: 3,
      totalChunks: 2,
      snapshot: {
        fullSnapshot: true,
        shape: 'single',
        fileNames: ['Dictionary_Import.csv'],
      },
    }).join(' '),
    /chunkIndex cannot be greater than totalChunks/
  );
  assert.match(
    getDictionarySnapshotModeErrors({
      mode: 'merge_mark_missing',
      importRunId: 'run',
      chunkIndex: 2,
      totalChunks: 2,
      snapshot: {
        fullSnapshot: true,
        shape: 'multipart',
        fileNames: [
          'Dictionary_Import_part_001_of_003.csv',
          'Dictionary_Import_part_003_of_003.csv',
        ],
      },
    }).join(' '),
    /Missing multipart file for part 2 of 3/
  );
  assert.deepEqual(
    getDictionarySnapshotModeErrors({
      mode: 'merge_mark_missing',
      importRunId: 'run',
      chunkIndex: 2,
      totalChunks: 2,
      snapshot: {
        fullSnapshot: true,
        shape: 'multipart',
        fileNames: [
          'Dictionary_Import_part_001_of_002.csv',
          'Dictionary_Import_part_002_of_002.csv',
        ],
      },
    }),
    []
  );

  assert.deepEqual(
    getDictionarySnapshotModeErrors({
      mode: 'merge_mark_missing',
      requireUploadChunkMetadata: false,
      snapshot: {
        fullSnapshot: true,
        shape: 'single',
        fileNames: ['Dictionary_Import.csv'],
      },
    }),
    []
  );
  assert.match(
    getDictionarySnapshotModeErrors({
      mode: 'merge_mark_missing',
      requireUploadChunkMetadata: false,
      snapshot: {
        fullSnapshot: true,
        shape: 'multipart',
        fileNames: [
          'Dictionary_Import_part_001_of_003.csv',
          'Dictionary_Import_part_003_of_003.csv',
        ],
      },
    }).join(' '),
    /Missing multipart file for part 2 of 3/
  );
  assert.match(
    getDictionarySnapshotModeErrors({
      mode: 'merge_mark_missing',
      requireUploadChunkMetadata: false,
      snapshot: {
        fullSnapshot: true,
        shape: 'single',
        fileNames: [
          'Dictionary_Import_part_001_of_002.csv',
          'Dictionary_Import_part_002_of_002.csv',
        ],
      },
    }).join(' '),
    /Snapshot shape single does not match selected files \(multipart\)/
  );

  const previewIncomingRows = [
    { instanceId: '0xAAA', instanceIdShort: 'AAA', pack: 'BASE_GAME', lang: 'English' },
    { instanceId: '0xBBB', instanceIdShort: 'BBB', pack: 'BASE_GAME', lang: 'English' },
    { instanceId: '0xCCC', instanceIdShort: 'CCC', pack: 'EP01', lang: 'English' },
    { instanceId: '0xCCC', instanceIdShort: 'CCC', pack: 'EP01', lang: 'English' },
  ];
  const previewActiveRows = [
    { instanceId: '0xAAA', instanceIdShort: 'AAA', pack: 'BASE_GAME', lang: 'English' },
    { instanceId: '0xDDD', instanceIdShort: 'DDD', pack: 'BASE_GAME', lang: 'English' },
    { instanceId: '0xDDD', instanceIdShort: 'DDD', pack: 'BASE_GAME', lang: 'English' },
    { instanceId: '0xCCC', instanceIdShort: 'CCC', pack: 'EP01', lang: 'English' },
    { instanceId: '0xEEE', instanceIdShort: 'EEE', pack: 'EP02', lang: 'English' },
  ];
  const previewIncomingSnapshot = JSON.stringify(previewIncomingRows);
  const previewActiveSnapshot = JSON.stringify(previewActiveRows);
  const preview = buildDictionarySourceSnapshotPreviewResult(previewIncomingRows, previewActiveRows, 4);
  assert.equal(JSON.stringify(previewIncomingRows), previewIncomingSnapshot);
  assert.equal(JSON.stringify(previewActiveRows), previewActiveSnapshot);
  assert.equal(preview.totalIncomingRows, 4);
  assert.equal(preview.incomingSourceRows, 4);
  assert.equal(preview.uniqueIncomingKeys, 3);
  assert.equal(preview.scopeCount, 2);
  assert.equal(preview.activeRowCount, 3);
  assert.equal(preview.missingCount, 1);
  assert.deepEqual(preview.missingSamples, [
    { instanceId: '0xDDD', instanceIdShort: 'DDD', pack: 'BASE_GAME', locale: 'English' },
  ]);
  assert.equal(preview.scopes.find((scope) => scope.pack === 'BASE_GAME')?.missingCount, 1);
  assert.equal(preview.scopes.find((scope) => scope.pack === 'EP01')?.missingCount, 0);
  const limitedPreview = buildDictionarySourceSnapshotPreviewResult(previewIncomingRows, previewActiveRows, 4, 0);
  assert.equal(limitedPreview.missingCount, 1);
  assert.deepEqual(limitedPreview.missingSamples, []);

  const { POST: postSourcePreview } = await import('../app/api/ingest/source/preview/route');
  const invalidPreviewResponse = await suppressExpectedApiError(() =>
    postSourcePreview(new Request('http://localhost/api/ingest/source/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scopes: [{ Pack: 'Base Game', Locale: 'English', Keys: 'AAA' }],
        snapshot: {
          fullSnapshot: true,
          shape: 'multipart',
          fileNames: ['Dictionary_Import_part_001_of_002.csv'],
        },
      }),
    }))
  );
  const invalidPreviewPayload = await invalidPreviewResponse.json() as {
    success?: boolean;
    error?: { code?: string; message?: string };
  };
  assert.equal(invalidPreviewResponse.status, 400);
  assert.equal(invalidPreviewPayload.success, false);
  assert.equal(invalidPreviewPayload.error?.code, 'INVALID_FULL_SNAPSHOT');
  assert.match(invalidPreviewPayload.error?.message ?? '', /Missing multipart files/);

  const largeCompactPreviewResponse = await suppressExpectedApiError(() =>
    postSourcePreview(new Request('http://localhost/api/ingest/source/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scopes: [{
          Pack: 'Base Game',
          Locale: 'English',
          Keys: Array.from({ length: 250_001 }, (_, index) => index.toString(16)).join('\n'),
        }],
        snapshot: {
          fullSnapshot: true,
          shape: 'multipart',
          fileNames: ['Dictionary_Import_part_001_of_002.csv'],
        },
      }),
    }))
  );
  const largeCompactPreviewPayload = await largeCompactPreviewResponse.json() as {
    success?: boolean;
    error?: { code?: string; message?: string };
  };
  assert.equal(largeCompactPreviewResponse.status, 400);
  assert.equal(largeCompactPreviewPayload.error?.code, 'INVALID_FULL_SNAPSHOT');
  assert.doesNotMatch(largeCompactPreviewPayload.error?.message ?? '', /250,000|TOO_MANY_PREVIEW_ROWS/);

  const { POST: postSourceUpload } = await import('../app/api/ingest/source/route');
  const allBlankUploadResponse = await suppressExpectedApiError(() =>
    postSourceUpload(new Request('http://localhost/api/ingest/source', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rows: [{ Key: '0x001DDC95', Pack: 'EP07', Locale: 'Czech', 'Source Text': '' }],
      }),
    }))
  );
  const allBlankUploadPayload = await allBlankUploadResponse.json() as {
    success?: boolean;
    error?: { code?: string; message?: string };
  };
  assert.equal(allBlankUploadResponse.status, 400);
  assert.equal(allBlankUploadPayload.success, false);
  assert.equal(allBlankUploadPayload.error?.code, 'EMPTY_FILE');

  console.log('dictionary import hardening tests passed');
}

void main();
