// Wiki import run fingerprint (one for the list route and the archive service, SPEC default 13) and the two bucket
// builders, which still differ on the fanon source label.

export function getSummaryString(summary: Record<string, unknown>, key: string): string | null {
  const value = summary[key];
  return typeof value === 'string' ? value : null;
}

export function getSummaryNumber(summary: Record<string, unknown>, key: string): number | null {
  const value = summary[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** A blank string counts as missing, so a blank `maxRevisionTimestamp` still falls back to `dumpTimestamp`. */
export function getWikiRunFingerprint(run: {
  processedCount: number;
  summary: Record<string, unknown>;
}): string {
  const sourceLabel = readString(run.summary, 'sourceLabel') ?? 'unknown_source';
  const apiMode = readString(run.summary, 'apiMode') ?? 'local';
  const namespaceScope = readString(run.summary, 'namespaceScope') ?? inferNamespaceScope(sourceLabel);
  const pageCount = getSummaryNumber(run.summary, 'pageCount') ?? 'n/a';
  const chunkCount = getSummaryNumber(run.summary, 'chunkCount') ?? run.processedCount;
  const maxRevisionId = getSummaryNumber(run.summary, 'maxRevisionId') ?? 'n/a';
  const maxRevisionTimestamp =
    readString(run.summary, 'maxRevisionTimestamp') ??
    readString(run.summary, 'dumpTimestamp') ??
    'n/a';

  return [
    sourceLabel,
    apiMode,
    namespaceScope,
    pageCount,
    chunkCount,
    maxRevisionId,
    maxRevisionTimestamp,
  ].join('|');
}

export function getWikiRunBucket(summary: Record<string, unknown>): 'local_dump' | 'api_full' | 'api_delta' | 'unknown' {
  const sourceLabel = getSummaryString(summary, 'sourceLabel');
  const apiMode = getSummaryString(summary, 'apiMode');
  if (sourceLabel === 'local_xml_dump') return 'local_dump';
  if (isSimsFandomApiSource(sourceLabel) && apiMode === 'full') return 'api_full';
  if (isSimsFandomApiSource(sourceLabel) && apiMode === 'delta') return 'api_delta';
  return 'unknown';
}

export function isSimsFandomApiSource(sourceLabel: string | null | undefined): boolean {
  return sourceLabel === 'sims_fandom_api' || sourceLabel === 'sims_fandom_api_fanon';
}

export function inferNamespaceScope(sourceLabel: string | null | undefined): 'main' | 'fanon' | 'unknown' {
  if (sourceLabel === 'sims_fandom_api_fanon') return 'fanon';
  if (sourceLabel === 'sims_fandom_api') return 'main';
  return 'unknown';
}

// Archive service (`services/wiki-run-archive.service.ts`) helpers.

export type WikiRunRow = {
  id: string;
  processedCount: number;
  pendingVectorRefresh: boolean;
  summary: unknown;
  createdAt: Date;
};

export function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function readString(summary: Record<string, unknown>, key: string): string | null {
  const value = summary[key];
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

export function getArchiveWikiRunBucket(row: WikiRunRow): string {
  const summary = asObject(row.summary);
  const sourceLabel = readString(summary, 'sourceLabel');
  const apiMode = readString(summary, 'apiMode');
  if (sourceLabel === 'local_xml_dump') return 'local_dump';
  if (sourceLabel === 'sims_fandom_api' && apiMode === 'full') return 'api_full';
  if (sourceLabel === 'sims_fandom_api' && apiMode === 'delta') return 'api_delta';
  return 'unknown';
}
