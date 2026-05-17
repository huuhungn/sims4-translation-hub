import {
  LOCALE_OPTIONS,
  normalizeLocaleName,
  normalizePackTag,
  PACK_OPTIONS,
} from './sims-reference';

export type DictionarySourceRow = {
  Key?: string;
  Pack?: string;
  Locale?: string;
  'Source Text'?: string;
  [key: string]: string | undefined;
};

export type DictionaryPartInfo = {
  partIndex: number;
  totalParts: number;
};

export type DictionaryImportShape = 'single' | 'multipart';

export type DictionarySourceSnapshotMetadata = {
  fullSnapshot?: boolean;
  shape?: DictionaryImportShape;
  fileNames?: string[];
};

export type DictionarySnapshotModeInput = {
  mode?: 'merge' | 'merge_mark_missing';
  importRunId?: string;
  chunkIndex?: number;
  totalChunks?: number;
  snapshot?: DictionarySourceSnapshotMetadata | null;
  requireUploadChunkMetadata?: boolean;
};

export type DictionaryFileOrderResult<T extends { name: string }> = {
  files: T[];
  shape: DictionaryImportShape;
  blockingErrors: string[];
  warnings: string[];
};

export type DictionaryValidationSummary = {
  totalRows: number;
  importableTextCount: number;
  localeCount: number;
  packCount: number;
  locales: string[];
  packs: string[];
  duplicateNaturalKeyCount: number;
  missingKeyCount: number;
  missingTextCount: number;
  unknownLocales: string[];
  unknownPacks: string[];
  multilineCount: number;
  taggedTextCount: number;
  variableTokenCount: number;
  blockingErrors: string[];
  warnings: string[];
};

const PART_FILENAME_RE = /^Dictionary_Import_part_(\d{3})_of_(\d{3})\.csv$/i;
const KNOWN_LOCALES = new Set(LOCALE_OPTIONS.map((option) => option.name));
const KNOWN_PACKS = new Set(PACK_OPTIONS.map((option) => option.tag));

export function getDictionaryPartInfo(filename: string): DictionaryPartInfo | null {
  const match = filename.match(PART_FILENAME_RE);
  if (!match) return null;

  const partIndex = Number.parseInt(match[1], 10);
  const totalParts = Number.parseInt(match[2], 10);
  if (!Number.isInteger(partIndex) || !Number.isInteger(totalParts) || partIndex < 1 || totalParts < 1) {
    return null;
  }

  return { partIndex, totalParts };
}

export function orderDictionarySourceFiles<T extends { name: string }>(
  files: T[]
): DictionaryFileOrderResult<T> {
  if (files.length <= 1) {
    const partInfo = files[0] ? getDictionaryPartInfo(files[0].name) : null;
    if (partInfo && partInfo.totalParts > 1) {
      return {
        files,
        shape: 'multipart',
        blockingErrors: [`Missing multipart files for ${files[0].name}; select all ${partInfo.totalParts} parts together.`],
        warnings: [],
      };
    }

    return { files, shape: 'single', blockingErrors: [], warnings: [] };
  }

  const partEntries = files.map((file) => ({ file, info: getDictionaryPartInfo(file.name) }));
  const nonPartFiles = partEntries.filter((entry) => !entry.info);
  if (nonPartFiles.length > 0) {
    return {
      files,
      shape: 'multipart',
      blockingErrors: [
        'Multiple source files must use Dictionary_Import_part_001_of_00N.csv naming.',
      ],
      warnings: [],
    };
  }

  const totalParts = partEntries[0]?.info?.totalParts ?? 0;
  const blockingErrors: string[] = [];
  const seen = new Set<number>();

  for (const entry of partEntries) {
    if (!entry.info) continue;
    if (entry.info.totalParts !== totalParts) {
      blockingErrors.push('Multipart files disagree on total part count.');
    }
    if (seen.has(entry.info.partIndex)) {
      blockingErrors.push(`Duplicate multipart file for part ${entry.info.partIndex}.`);
    }
    seen.add(entry.info.partIndex);
  }

  for (let part = 1; part <= totalParts; part += 1) {
    if (!seen.has(part)) {
      blockingErrors.push(`Missing multipart file for part ${part} of ${totalParts}.`);
    }
  }

  if (files.length !== totalParts) {
    blockingErrors.push(`Expected ${totalParts} multipart files, but ${files.length} were selected.`);
  }

  return {
    files: [...partEntries]
      .sort((left, right) => (left.info?.partIndex ?? 0) - (right.info?.partIndex ?? 0))
      .map((entry) => entry.file),
    shape: 'multipart',
    blockingErrors: [...new Set(blockingErrors)],
    warnings: [],
  };
}

export function getDictionarySnapshotModeErrors(input: DictionarySnapshotModeInput): string[] {
  if (input.mode !== 'merge_mark_missing') {
    return [];
  }

  const errors: string[] = [];
  const snapshot = input.snapshot;
  const fileNames = snapshot?.fileNames?.map((name) => name.trim()).filter(Boolean) ?? [];
  const requireUploadChunkMetadata = input.requireUploadChunkMetadata !== false;

  if (!snapshot?.fullSnapshot) {
    errors.push('Full snapshot metadata is required before source rows can be marked missing.');
  }

  if (requireUploadChunkMetadata) {
    if (!input.importRunId) {
      errors.push('Full snapshot mode requires an importRunId shared by all chunks.');
    }

    if (!input.chunkIndex || !input.totalChunks) {
      errors.push('Full snapshot mode requires chunkIndex and totalChunks.');
    } else if (input.chunkIndex > input.totalChunks) {
      errors.push('chunkIndex cannot be greater than totalChunks.');
    }
  }

  if (snapshot?.shape !== 'single' && snapshot?.shape !== 'multipart') {
    errors.push('Full snapshot mode requires snapshot.shape to be single or multipart.');
  }

  if (fileNames.length === 0) {
    errors.push('Full snapshot mode requires at least one source filename.');
  } else {
    const ordered = orderDictionarySourceFiles(fileNames.map((name) => ({ name })));
    errors.push(...ordered.blockingErrors);

    if (snapshot?.shape && ordered.shape !== snapshot.shape) {
      errors.push(`Snapshot shape ${snapshot.shape} does not match selected files (${ordered.shape}).`);
    }
  }

  return [...new Set(errors)];
}

function hasTagLikeText(value: string): boolean {
  return /<\/?[A-Za-z][^>]*>/.test(value);
}

function hasVariableToken(value: string): boolean {
  return /\{\d+(?:\.[^}]+)?\}/.test(value);
}

export function buildDictionaryValidationSummary(
  rows: DictionarySourceRow[],
  initialBlockingErrors: string[] = [],
  initialWarnings: string[] = []
): DictionaryValidationSummary {
  const locales = new Set<string>();
  const packs = new Set<string>();
  const unknownLocales = new Set<string>();
  const unknownPacks = new Set<string>();
  const naturalKeys = new Set<string>();
  let duplicateNaturalKeyCount = 0;
  let missingKeyCount = 0;
  let missingTextCount = 0;
  let importableTextCount = 0;
  let multilineCount = 0;
  let taggedTextCount = 0;
  let variableTokenCount = 0;

  for (const row of rows) {
    const key = String(row.Key ?? '').trim();
    const pack = String(row.Pack ?? '').trim();
    const locale = String(row.Locale ?? '').trim();
    const sourceText = String(row['Source Text'] ?? '');
    const normalizedPack = normalizePackTag(pack);
    const normalizedLocale = normalizeLocaleName(locale);

    if (!key) missingKeyCount += 1;
    if (!sourceText.trim()) {
      missingTextCount += 1;
    } else {
      importableTextCount += 1;
    }

    if (pack) {
      packs.add(normalizedPack || pack);
      if (!KNOWN_PACKS.has(normalizedPack)) unknownPacks.add(pack);
    }

    if (locale) {
      locales.add(normalizedLocale || locale);
      if (!KNOWN_LOCALES.has(normalizedLocale)) unknownLocales.add(locale);
    }

    if (key && pack && locale) {
      const naturalKey = `${key}|${normalizedPack || pack}|${normalizedLocale || locale}`;
      if (naturalKeys.has(naturalKey)) {
        duplicateNaturalKeyCount += 1;
      } else {
        naturalKeys.add(naturalKey);
      }
    }

    if (sourceText.includes('\n') || sourceText.includes('\r')) multilineCount += 1;
    if (hasTagLikeText(sourceText)) taggedTextCount += 1;
    if (hasVariableToken(sourceText)) variableTokenCount += 1;
  }

  const blockingErrors = [...initialBlockingErrors];
  if (rows.length === 0) blockingErrors.push('No valid data rows found in the uploaded file.');
  if (missingKeyCount > 0) blockingErrors.push(`${missingKeyCount} row(s) are missing Key.`);
  if (rows.length > 0 && importableTextCount === 0) {
    blockingErrors.push('No importable Source Text rows found in the uploaded file.');
  }

  const warnings = [...initialWarnings];
  if (missingTextCount > 0) warnings.push(`${missingTextCount} blank Source Text row(s) will be skipped.`);
  if (duplicateNaturalKeyCount > 0) warnings.push(`${duplicateNaturalKeyCount} duplicate Key + Pack + Locale row(s) detected.`);
  if (unknownPacks.size > 0) warnings.push(`${unknownPacks.size} unknown pack value(s) detected.`);
  if (unknownLocales.size > 0) warnings.push(`${unknownLocales.size} unknown locale value(s) detected.`);

  return {
    totalRows: rows.length,
    importableTextCount,
    localeCount: locales.size,
    packCount: packs.size,
    locales: [...locales].sort(),
    packs: [...packs].sort(),
    duplicateNaturalKeyCount,
    missingKeyCount,
    missingTextCount,
    unknownLocales: [...unknownLocales].sort(),
    unknownPacks: [...unknownPacks].sort(),
    multilineCount,
    taggedTextCount,
    variableTokenCount,
    blockingErrors: [...new Set(blockingErrors)],
    warnings: [...new Set(warnings)],
  };
}
