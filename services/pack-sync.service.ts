import { and, asc, count, desc, eq, ilike, inArray, ne, or, sql, type SQL } from 'drizzle-orm';
import { db } from '@/db';
import { dlcCatalog, simsPacks, simsUnmappedDlcs, type NewSimsPack, type SimsPack, type SimsPackType } from '@/db/schema';
import packOverridesJson from '@/data/pack-overrides.json';
import { SIMS_PACK_REGISTRY, type SimsPackRegistryEntry } from '@/data/sims-packs.registry';
import { DatabaseError, NotFoundError } from '@/lib/errors';
import { parseEaDlcUnlockerConfig } from '@/services/ea-dlc-unlocker';

const SIMS_4_STEAM_APP_ID = 1222670;
const EXCLUDED_STEAM_APP_IDS = [
  1235765, // Digital Deluxe Upgrade (not a standalone DLC)
  1271134, // Grim's Ghoulish Guitar (The Sims Mobile cross-promo)
  1271135, // The Family Portrait (The Sims Mobile cross-promo)
  1271130, // Digital Soundtrack (non-game content)
  1271136, // Plumbob Light Awards (base game reward, not a DLC)
  1271137, // P.R.I.M.A 3000 (base game reward, not a DLC)
];
const STEAM_APPDETAILS_URL = 'https://store.steampowered.com/api/appdetails';
const STEAM_FETCH_CONCURRENCY = 6;
const SIMS_BRAND_PREFIX = 'The Sims\u2122 4';
const DEFAULT_PACK_TYPE_ORDER: SimsPackType[] = [
  'expansion',
  'game_pack',
  'stuff_pack',
  'kit',
  'creator_kit',
  'extra_content',
  'base_game',
  'unknown',
];

type SteamReleaseDate = {
  coming_soon?: boolean;
  date?: string;
};

type SteamPriceOverview = {
  currency?: string;
  final?: number;
};

type SteamAppDetails = {
  type?: string;
  name?: string;
  steam_appid?: number;
  dlc?: number[];
  release_date?: SteamReleaseDate;
  header_image?: string;
  capsule_image?: string;
  capsule_imagev5?: string;
  short_description?: string;
  about_the_game?: string;
  detailed_description?: string;
  price_overview?: SteamPriceOverview;
};

type SteamAppResponse = Record<string, { success?: boolean; data?: SteamAppDetails }>;

type SimsPackOverride = {
  packCode: string;
  name?: string;
  releaseDate?: string | null;
  steamAppId?: number;
  relatedSteamAppIds?: number[];
  headerImage?: string | null;
  customStoreUrl?: string | null;
  description?: string | null;
  packType?: SimsPackType;
  themeColor?: string;
};

export type PackSortKey = 'releaseDate' | 'name' | 'packCode' | 'packType';
export type PackSortDirection = 'asc' | 'desc';

export type ListSimsPacksOptions = {
  q?: string;
  packType?: SimsPackType | 'all';
  sort?: PackSortKey;
  direction?: PackSortDirection;
};

export type SimsPackDto = {
  id: number;
  packCode: string;
  packType: SimsPackType;
  name: string;
  slug: string;
  steamAppId: number | null;
  releaseDate: string | null;
  headerImage: string | null;
  customStoreUrl: string | null;
  capsuleImage: string | null;
  description: string | null;
  priceFinal: number | null;
  priceCurrency: string | null;
  themeColor: string;
  isActive: boolean;
  syncSource: string;
  lastSyncedAt: string | null;
};

export type UpdateSimsPackInput = {
  packCode?: string;
  name?: string;
  packType?: SimsPackType;
  releaseDate?: string | null;
  steamAppId?: number | null;
  headerImage?: string | null;
  customStoreUrl?: string | null;
};

export type UnmappedSteamDlc = {
  steamAppId: number;
  name: string;
  releaseDate: string | null;
  headerImage: string | null;
};

export type FailedSteamFetch = {
  steamAppId: number;
  reason: string;
};

export type PackSyncPackChange = {
  packCode: string;
  name: string;
  changedFields: string[];
};

export type PackSyncResult = {
  insertedCount: number;
  updatedCount: number;
  unchangedCount: number;
  insertedPacks: PackSyncPackChange[];
  updatedPacks: PackSyncPackChange[];
  unmappedSteamDlc: UnmappedSteamDlc[];
  failedFetches: FailedSteamFetch[];
  syncedAt: string;
};

export function comparePackCodes(left: string, right: string): number {
  if (left === 'BASE_GAME' && right !== 'BASE_GAME') return -1;
  if (right === 'BASE_GAME' && left !== 'BASE_GAME') return 1;

  const prefixOrder: Record<string, number> = { EP: 1, GP: 2, SP: 3, FP: 4, EC: 5 };
  const leftMatch = left.match(/^([A-Z]+)(\d+)$/);
  const rightMatch = right.match(/^([A-Z]+)(\d+)$/);

  if (leftMatch && rightMatch) {
    const leftPrefix = prefixOrder[leftMatch[1]] ?? 99;
    const rightPrefix = prefixOrder[rightMatch[1]] ?? 99;
    if (leftPrefix !== rightPrefix) return leftPrefix - rightPrefix;
    return Number(leftMatch[2]) - Number(rightMatch[2]);
  }

  return left.localeCompare(right, undefined, { numeric: true });
}

function normalizePackMatchText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[™®]/g, '')
    .replace(/â„¢/g, '')
    .replace(/\bthe\s+sims\s*4\b/g, '')
    .replace(/\b(expansion pack|game pack|stuff pack|creator kit|stuff|kit)\b/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function decodeHtmlEntities(value: string | null | undefined): string {
  return String(value ?? '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function sanitizeSteamDescription(value: string | null | undefined): string | null {
  const text = decodeHtmlEntities(value)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text || null;
}

function isValidDateParts(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function normalizeReleaseDate(value: string | null | undefined): string | null {
  const raw = String(value ?? '').trim();
  if (!raw) return null;

  const normalized = raw.toLowerCase();
  if (
    normalized.includes('coming soon') ||
    normalized.includes('tba') ||
    normalized.includes('to be announced')
  ) {
    return null;
  }

  const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    const [, yearText, monthText, dayText] = isoMatch;
    const year = Number(yearText);
    const month = Number(monthText);
    const day = Number(dayText);
    return isValidDateParts(year, month, day) ? raw : null;
  }

  const monthMap: Record<string, number> = {
    jan: 1,
    january: 1,
    feb: 2,
    february: 2,
    mar: 3,
    march: 3,
    apr: 4,
    april: 4,
    may: 5,
    jun: 6,
    june: 6,
    jul: 7,
    july: 7,
    aug: 8,
    august: 8,
    sep: 9,
    sept: 9,
    september: 9,
    oct: 10,
    october: 10,
    nov: 11,
    november: 11,
    dec: 12,
    december: 12,
  };

  const steamMatch = raw.match(/^([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})$/);
  if (steamMatch) {
    const [, monthName, dayText, yearText] = steamMatch;
    const month = monthMap[monthName.toLowerCase()];
    const day = Number(dayText);
    const year = Number(yearText);
    if (month && isValidDateParts(year, month, day)) {
      return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  return null;
}

function parseSteamReleaseDate(value: SteamReleaseDate | undefined): string | null {
  if (!value?.date || value.coming_soon) return null;
  return normalizeReleaseDate(value.date);
}

function ensureSimsBrandName(value: string | null | undefined): string {
  const raw = decodeHtmlEntities(value).trim();
  if (!raw) return SIMS_BRAND_PREFIX;

  if (/^the sims(?:™|®|\u2122|\u00ae)?\s*4\b/i.test(raw)) {
    return raw.replace(/^The Sims(?:™|®|\u2122|\u00ae)?\s*4/i, SIMS_BRAND_PREFIX).trim();
  }

  return `${SIMS_BRAND_PREFIX} ${raw}`;
}

function toIsoString(value: Date | string | null): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : value;
}

function toPackDto(row: SimsPack): SimsPackDto {
  return {
    id: row.id,
    packCode: row.packCode,
    packType: row.packType,
    name: row.name,
    slug: row.slug,
    steamAppId: row.steamAppId ?? null,
    releaseDate: row.releaseDate ?? null,
    headerImage: row.headerImage ?? null,
    customStoreUrl: row.customStoreUrl ?? null,
    capsuleImage: row.capsuleImage ?? null,
    description: row.description ?? null,
    priceFinal: row.priceFinal ?? null,
    priceCurrency: row.priceCurrency ?? null,
    themeColor: row.themeColor,
    isActive: row.isActive,
    syncSource: row.syncSource,
    lastSyncedAt: toIsoString(row.lastSyncedAt),
  };
}

function inferPackTypeFromCode(code: string): SimsPackType {
  const prefix = code.substring(0, 2).toUpperCase();
  if (prefix === 'EP') return 'expansion';
  if (prefix === 'GP') return 'game_pack';
  if (prefix === 'SP') return 'stuff_pack';
  if (prefix === 'FP') return 'extra_content';
  if (prefix === 'EC') return 'extra_content';
  return 'unknown';
}

function getThemeColorFromCode(code: string): string {
  const prefix = code.substring(0, 2).toUpperCase();
  if (prefix === 'EP') return '#00b0ba';
  if (prefix === 'GP') return '#444ce7';
  if (prefix === 'SP') return '#12b76a';
  if (prefix === 'FP' || prefix === 'EC') return '#f79009';
  return '#667085';
}

function buildAliasMap(registry: SimsPackRegistryEntry[]): Map<string, SimsPackRegistryEntry> {
  const aliases = new Map<string, SimsPackRegistryEntry>();
  for (const entry of registry) {
    for (const alias of entry.aliases) {
      const normalized = normalizePackMatchText(alias);
      if (normalized && !aliases.has(normalized)) {
        aliases.set(normalized, entry);
      }
    }
  }
  return aliases;
}

function getPackOverrides(): SimsPackOverride[] {
  return (packOverridesJson as SimsPackOverride[])
    .map((override) => ({
      ...override,
      packCode: override.packCode?.trim().toUpperCase(),
      relatedSteamAppIds: [...new Set((override.relatedSteamAppIds ?? []).filter(Number.isFinite))],
    }))
    .filter((override) => Boolean(override.packCode));
}

function buildOverrideMaps() {
  const overrides = getPackOverrides();
  const byCode = new Map(overrides.map((override) => [override.packCode, override]));
  const bySteamAppId = new Map<number, SimsPackOverride>();

  for (const override of overrides) {
    if (Number.isFinite(override.steamAppId)) {
      bySteamAppId.set(Number(override.steamAppId), override);
    }

    for (const relatedId of override.relatedSteamAppIds ?? []) {
      bySteamAppId.set(relatedId, override);
    }
  }

  return { overrides, byCode, bySteamAppId };
}

function buildSteamUrl(appId: number, filters = 'basic,release_date,price_overview'): string {
  const params = new URLSearchParams({
    appids: String(appId),
    filters,
    cc: 'US',
    l: 'en',
  });
  return `${STEAM_APPDETAILS_URL}?${params.toString()}`;
}

async function fetchSteamAppDetails(appId: number): Promise<SteamAppDetails | null> {
  const response = await fetch(buildSteamUrl(appId), {
    cache: 'no-store',
    headers: {
      Accept: 'application/json',
      'User-Agent': 'sims4-translation-hub/pack-sync',
    },
  });

  if (!response.ok) {
    throw new Error(`Steam appdetails returned HTTP ${response.status}`);
  }

  const payload = (await response.json()) as SteamAppResponse;
  const node = payload[String(appId)];
  if (!node?.success || !node.data) return null;
  return node.data;
}

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      await worker(items[index]);
    }
  });

  await Promise.all(runners);
}

async function fetchSteamDlcCatalog(): Promise<{
  detailsByAppId: Map<number, SteamAppDetails>;
  failedFetches: FailedSteamFetch[];
}> {
  const detailsByAppId = new Map<number, SteamAppDetails>();
  const failedFetches: FailedSteamFetch[] = [];

  let baseDetails: SteamAppDetails | null = null;
  try {
    baseDetails = await fetchSteamAppDetails(SIMS_4_STEAM_APP_ID);
    if (baseDetails) {
      detailsByAppId.set(SIMS_4_STEAM_APP_ID, {
        ...baseDetails,
        steam_appid: SIMS_4_STEAM_APP_ID,
      });
    }
  } catch (error) {
    failedFetches.push({
      steamAppId: SIMS_4_STEAM_APP_ID,
      reason: error instanceof Error ? error.message : 'Failed to fetch The Sims 4 base app details.',
    });
  }

  const { overrides } = buildOverrideMaps();
  const overrideSteamAppIds = overrides.flatMap((override) => [
    ...(Number.isFinite(override.steamAppId) ? [Number(override.steamAppId)] : []),
    ...(override.relatedSteamAppIds ?? []),
  ]);
  const steamAppIds = [...new Set([...(baseDetails?.dlc ?? []), ...overrideSteamAppIds])]
    .filter((steamAppId) => steamAppId !== SIMS_4_STEAM_APP_ID && !EXCLUDED_STEAM_APP_IDS.includes(steamAppId));

  await runWithConcurrency(steamAppIds, STEAM_FETCH_CONCURRENCY, async (steamAppId) => {
    try {
      const details = await fetchSteamAppDetails(steamAppId);
      if (details?.type === 'dlc' && details.name) {
        detailsByAppId.set(steamAppId, details);
      }
    } catch (error) {
      failedFetches.push({
        steamAppId,
        reason: error instanceof Error ? error.message : 'Failed to fetch Steam DLC details.',
      });
    }
  });

  return { detailsByAppId, failedFetches };
}

function buildPackRows(
  detailsByAppId: Map<number, SteamAppDetails>,
  syncedAt: Date,
  registry: SimsPackRegistryEntry[]
): { rows: NewSimsPack[]; unmappedSteamDlc: UnmappedSteamDlc[] } {
  const aliasMap = buildAliasMap(registry);
  const { byCode: overrideByCode, bySteamAppId: overrideBySteamAppId } = buildOverrideMaps();
  const steamByRegistryCode = new Map<string, SteamAppDetails>();
  const matchedSteamAppIds = new Set<number>();
  const unmappedSteamDlc: UnmappedSteamDlc[] = [];

  for (const [steamAppId, details] of detailsByAppId) {
    const overrideBySteam = overrideBySteamAppId.get(steamAppId);
    const seededByOverride = overrideBySteam
      ? registry.find((entry) => entry.packCode === overrideBySteam.packCode)
      : undefined;
    const seededByAppId = registry.find((entry) => entry.steamAppId === steamAppId);
    const seededByName = details.name ? aliasMap.get(normalizePackMatchText(details.name)) : undefined;
    const registryEntry = seededByOverride ?? seededByAppId ?? seededByName;

    if (!registryEntry) {
      unmappedSteamDlc.push({
        steamAppId,
        name: details.name ?? `Steam App ${steamAppId}`,
        releaseDate: parseSteamReleaseDate(details.release_date),
        headerImage: details.header_image ?? null,
      });
      continue;
    }

    steamByRegistryCode.set(registryEntry.packCode, details);
    matchedSteamAppIds.add(steamAppId);
  }

  const rows = registry.map((entry) => {
    const override = overrideByCode.get(entry.packCode);
    const steam = steamByRegistryCode.get(entry.packCode);
    const hasOverrideReleaseDate = override ? Object.prototype.hasOwnProperty.call(override, 'releaseDate') : false;
    const baseName = override?.name ?? steam?.name ?? entry.name;
    return {
      packCode: entry.packCode,
      packType: override?.packType ?? entry.packType,
      name: ensureSimsBrandName(baseName),
      slug: entry.slug,
      steamAppId: override?.steamAppId ?? steam?.steam_appid ?? entry.steamAppId ?? null,
      releaseDate: hasOverrideReleaseDate ? normalizeReleaseDate(override?.releaseDate) : parseSteamReleaseDate(steam?.release_date),
      headerImage: override?.headerImage ?? steam?.header_image ?? null,
      customStoreUrl: override?.customStoreUrl ?? null,
      capsuleImage: steam?.capsule_image ?? steam?.capsule_imagev5 ?? null,
      description: sanitizeSteamDescription(override?.description ?? steam?.short_description ?? steam?.about_the_game ?? steam?.detailed_description),
      priceFinal: steam?.price_overview?.final ?? null,
      priceCurrency: steam?.price_overview?.currency ?? null,
      themeColor: override?.themeColor ?? entry.themeColor,
      isActive: true,
      syncSource: override && steam ? 'override+steam' : override ? 'override' : steam ? 'seed+steam' : 'seed',
      rawMetadata: steam || override ? { steam: steam ?? null, override: override ?? null } : null,
      lastSyncedAt: syncedAt,
      updatedAt: syncedAt,
    } satisfies NewSimsPack;
  });

  return {
    rows,
    unmappedSteamDlc: unmappedSteamDlc.filter((item) => !matchedSteamAppIds.has(item.steamAppId)),
  };
}

function comparablePack(row: SimsPack | NewSimsPack) {
  return {
    packType: row.packType,
    name: row.name,
    slug: row.slug,
    steamAppId: row.steamAppId ?? null,
    releaseDate: row.releaseDate ?? null,
    headerImage: row.headerImage ?? null,
    customStoreUrl: row.customStoreUrl ?? null,
    capsuleImage: row.capsuleImage ?? null,
    description: row.description ?? null,
    priceFinal: row.priceFinal ?? null,
    priceCurrency: row.priceCurrency ?? null,
    themeColor: row.themeColor,
    isActive: row.isActive,
    syncSource: row.syncSource,
  };
}

function changedPackFields(existing: SimsPack, next: NewSimsPack): string[] {
  const existingComparable = comparablePack(existing);
  const nextComparable = comparablePack(next);

  return (Object.keys(nextComparable) as Array<keyof typeof nextComparable>).filter(
    (key) => existingComparable[key] !== nextComparable[key]
  );
}

function packsEqual(existing: SimsPack, next: NewSimsPack): boolean {
  return JSON.stringify(comparablePack(existing)) === JSON.stringify(comparablePack(next));
}

function preserveExistingWhenMissing<TValue>(nextValue: TValue | null | undefined, existingValue: TValue | null): TValue | null | undefined {
  return nextValue ?? existingValue;
}

function hasSteamMetadata(row: Pick<SimsPack | NewSimsPack, 'rawMetadata'>): boolean {
  const metadata = row.rawMetadata;
  if (!metadata || typeof metadata !== 'object') return false;
  return Boolean((metadata as { steam?: unknown }).steam);
}

function applyPackSyncProtection(existing: SimsPack, next: NewSimsPack): NewSimsPack {
  const shouldPreserveSteamMetadata = hasSteamMetadata(existing) && !hasSteamMetadata(next);
  const protectedNext: NewSimsPack = {
    ...next,
    steamAppId: preserveExistingWhenMissing(next.steamAppId, existing.steamAppId),
    releaseDate: preserveExistingWhenMissing(next.releaseDate, existing.releaseDate),
    headerImage: preserveExistingWhenMissing(next.headerImage, existing.headerImage),
    customStoreUrl: preserveExistingWhenMissing(next.customStoreUrl, existing.customStoreUrl),
    capsuleImage: preserveExistingWhenMissing(next.capsuleImage, existing.capsuleImage),
    description: preserveExistingWhenMissing(next.description, existing.description),
    priceFinal: preserveExistingWhenMissing(next.priceFinal, existing.priceFinal),
    priceCurrency: preserveExistingWhenMissing(next.priceCurrency, existing.priceCurrency),
    syncSource: shouldPreserveSteamMetadata ? existing.syncSource : next.syncSource,
    rawMetadata: shouldPreserveSteamMetadata ? existing.rawMetadata : (next.rawMetadata ?? existing.rawMetadata),
  };

  if (existing.syncSource !== 'manual') {
    return protectedNext;
  }

  return {
    ...protectedNext,
    name: existing.name,
    slug: existing.slug,
    steamAppId: existing.steamAppId,
    headerImage: existing.headerImage,
    customStoreUrl: existing.customStoreUrl,
    syncSource: existing.syncSource,
  };
}

async function mirrorDlcCatalog(rows: NewSimsPack[]) {
  if (rows.length === 0) return;

  await db
    .insert(dlcCatalog)
    .values(
      rows.map((row) => ({
        tag: row.packCode,
        displayName: row.name,
        packType: row.packType,
      }))
    )
    .onConflictDoUpdate({
      target: dlcCatalog.tag,
      set: {
        displayName: sql`excluded.display_name`,
        packType: sql`excluded.pack_type`,
        updatedAt: new Date(),
      },
    });
}

async function saveUnmappedDlcs(dlcs: UnmappedSteamDlc[], syncedAt: Date) {
  if (dlcs.length === 0) return;

  await db
    .insert(simsUnmappedDlcs)
    .values(
      dlcs.map((dlc) => ({
        steamAppId: dlc.steamAppId,
        name: dlc.name,
        releaseDate: dlc.releaseDate,
        headerImage: dlc.headerImage,
        lastSeenAt: syncedAt,
        updatedAt: syncedAt,
      }))
    )
    .onConflictDoUpdate({
      target: simsUnmappedDlcs.steamAppId,
      set: {
        name: sql`excluded.name`,
        releaseDate: sql`excluded.release_date`,
        headerImage: sql`excluded.header_image`,
        lastSeenAt: syncedAt,
        updatedAt: syncedAt,
      },
    });
}

export async function syncSimsPacks(options: { dryRun?: boolean; includeSteam?: boolean } = {}): Promise<PackSyncResult> {
  const syncedAt = new Date();

  try {
    const steamResult = options.includeSteam === false
      ? { detailsByAppId: new Map<number, SteamAppDetails>(), failedFetches: [] as FailedSteamFetch[] }
      : await fetchSteamDlcCatalog();

    const localPacks = await parseEaDlcUnlockerConfig();
    const extendedRegistry = [...SIMS_PACK_REGISTRY];
    for (const lp of localPacks) {
      if (lp.packCode && !extendedRegistry.some(e => e.packCode === lp.packCode)) {
        extendedRegistry.push({
          packCode: lp.packCode,
          name: lp.name.replace(/^The Sims[™®]? 4\s*/i, '').trim(),
          slug: lp.packCode.toLowerCase(),
          aliases: [lp.name],
          packType: inferPackTypeFromCode(lp.packCode),
          themeColor: getThemeColorFromCode(lp.packCode),
        });
      }
    }

    const { rows, unmappedSteamDlc } = buildPackRows(steamResult.detailsByAppId, syncedAt, extendedRegistry);
    const existingRows = await db.select().from(simsPacks);
    const existingByCode = new Map(existingRows.map((row) => [row.packCode, row]));
    const protectedRows = rows.map((row) => {
      const existing = existingByCode.get(row.packCode);
      return existing ? applyPackSyncProtection(existing, row) : row;
    });
    const mappedSteamAppIds = new Set(
      [...existingRows, ...protectedRows]
        .map((row) => row.steamAppId)
        .filter((id): id is number => id !== null && id !== undefined)
    );
    const visibleUnmappedSteamDlc = unmappedSteamDlc.filter((dlc) => !mappedSteamAppIds.has(dlc.steamAppId));

    let insertedCount = 0;
    let updatedCount = 0;
    let unchangedCount = 0;
    const insertedPacks: PackSyncPackChange[] = [];
    const updatedPacks: PackSyncPackChange[] = [];

    for (const row of protectedRows) {
      const existing = existingByCode.get(row.packCode);
      if (!existing) {
        insertedCount += 1;
        insertedPacks.push({
          packCode: row.packCode,
          name: row.name,
          changedFields: Object.keys(comparablePack(row)),
        });
      } else if (packsEqual(existing, row)) {
        unchangedCount += 1;
      } else {
        updatedCount += 1;
        updatedPacks.push({
          packCode: row.packCode,
          name: row.name,
          changedFields: changedPackFields(existing, row),
        });
      }
    }

    if (!options.dryRun && protectedRows.length > 0) {
      await db
        .insert(simsPacks)
        .values(protectedRows)
        .onConflictDoUpdate({
          target: simsPacks.packCode,
          set: {
            packType: sql`excluded.pack_type`,
            name: sql`case when ${simsPacks.syncSource} = 'manual' then ${simsPacks.name} else excluded.name end`,
            slug: sql`case when ${simsPacks.syncSource} = 'manual' then ${simsPacks.slug} else excluded.slug end`,
            steamAppId: sql`case when ${simsPacks.syncSource} = 'manual' then ${simsPacks.steamAppId} else coalesce(excluded.steam_app_id, ${simsPacks.steamAppId}) end`,
            releaseDate: sql`coalesce(excluded.release_date, ${simsPacks.releaseDate})`,
            headerImage: sql`case when ${simsPacks.syncSource} = 'manual' then ${simsPacks.headerImage} else coalesce(excluded.header_image, ${simsPacks.headerImage}) end`,
            customStoreUrl: sql`case when ${simsPacks.syncSource} = 'manual' then ${simsPacks.customStoreUrl} else excluded.custom_store_url end`,
            capsuleImage: sql`coalesce(excluded.capsule_image, ${simsPacks.capsuleImage})`,
            description: sql`coalesce(excluded.description, ${simsPacks.description})`,
            priceFinal: sql`coalesce(excluded.price_final, ${simsPacks.priceFinal})`,
            priceCurrency: sql`coalesce(excluded.price_currency, ${simsPacks.priceCurrency})`,
            themeColor: sql`excluded.theme_color`,
            isActive: sql`excluded.is_active`,
            syncSource: sql`case when ${simsPacks.syncSource} = 'manual' then ${simsPacks.syncSource} else excluded.sync_source end`,
            rawMetadata: sql`excluded.raw_metadata`,
            lastSyncedAt: sql`excluded.last_synced_at`,
            updatedAt: syncedAt,
          },
        });

      await mirrorDlcCatalog(protectedRows);
      await saveUnmappedDlcs(visibleUnmappedSteamDlc, syncedAt);

      // NEW: Clean up unmapped DLCs that are now matched or should be excluded
      const matchedAndExcludedIds = [...new Set([...mappedSteamAppIds, ...EXCLUDED_STEAM_APP_IDS])];
      if (matchedAndExcludedIds.length > 0) {
        await db
          .delete(simsUnmappedDlcs)
          .where(
            or(
              inArray(simsUnmappedDlcs.steamAppId, matchedAndExcludedIds),
              // Also remove items that haven't been seen in this sync if we did a full steam fetch
              options.includeSteam !== false ? ne(simsUnmappedDlcs.lastSeenAt, syncedAt) : undefined
            )
          );
      }
    }

    return {
      insertedCount,
      updatedCount,
      unchangedCount,
      insertedPacks,
      updatedPacks,
      unmappedSteamDlc: visibleUnmappedSteamDlc,
      failedFetches: steamResult.failedFetches,
      syncedAt: syncedAt.toISOString(),
    };
  } catch (error) {
    throw new DatabaseError('Failed to sync Sims pack catalog', error);
  }
}

export async function listSimsPacks(options: ListSimsPacksOptions = {}) {
  try {
    const clauses: SQL[] = [];
    const q = options.q?.trim();
    if (q) {
      const pattern = `%${q}%`;
      const searchClause = or(ilike(simsPacks.name, pattern), ilike(simsPacks.packCode, pattern));
      if (searchClause) clauses.push(searchClause);
    }

    if (options.packType && options.packType !== 'all') {
      clauses.push(eq(simsPacks.packType, options.packType));
    }

    const whereClause = clauses.length > 0 ? and(...clauses) : undefined;
    const sort = options.sort ?? 'releaseDate';
    const direction = options.direction ?? 'desc';
    const packTypeOrder = sql<number>`case ${simsPacks.packType}
      when 'expansion' then 1
      when 'game_pack' then 2
      when 'stuff_pack' then 3
      when 'kit' then 4
      when 'creator_kit' then 5
      when 'extra_content' then 6
      when 'base_game' then 7
      else 8
    end`;
    const sortColumn = sort === 'name' ? simsPacks.name : sort === 'packCode' ? simsPacks.packCode : sort === 'packType' ? packTypeOrder : simsPacks.releaseDate;
    const orderBy = sort === 'packType' ? asc(packTypeOrder) : direction === 'asc' ? asc(sortColumn) : desc(sortColumn);
    const secondaryOrderBy = sort === 'packType' ? desc(simsPacks.releaseDate) : asc(simsPacks.packCode);

    const packQuery = db.select().from(simsPacks);
    const countQuery = db.select({ total: count() }).from(simsPacks);
    const rows = whereClause
      ? await packQuery.where(whereClause).orderBy(orderBy, secondaryOrderBy, asc(simsPacks.packCode))
      : await packQuery.orderBy(orderBy, secondaryOrderBy, asc(simsPacks.packCode));
    const [{ total }] = whereClause ? await countQuery.where(whereClause) : await countQuery;
    const typeRows = await db
      .select({ packType: simsPacks.packType })
      .from(simsPacks)
      .groupBy(simsPacks.packType)
      .orderBy(asc(simsPacks.packType));
    const codeRows = await db
      .select({ packCode: simsPacks.packCode })
      .from(simsPacks)
      .where(eq(simsPacks.isActive, true));
    const packCodes = codeRows.map((row) => row.packCode).sort(comparePackCodes);

    return {
      packs: rows.map(toPackDto),
      total: Number(total ?? 0),
      availableTypes: typeRows.map((row) => row.packType),
      packCodes,
      packTypeOrder: DEFAULT_PACK_TYPE_ORDER,
    };
  } catch (error) {
    throw new DatabaseError('Failed to list Sims packs', error);
  }
}

export async function updateSimsPack(id: number, input: UpdateSimsPackInput): Promise<SimsPackDto> {
  try {
    const now = new Date();
    const patch: Partial<NewSimsPack> = {
      updatedAt: now,
      syncSource: 'manual',
    };

    if (input.packCode !== undefined) {
      patch.packCode = input.packCode.trim().toUpperCase();
    }

    if (input.name !== undefined) {
      patch.name = decodeHtmlEntities(input.name).trim();
    }

    if (input.packType !== undefined) {
      patch.packType = input.packType;
    }

    if (input.releaseDate !== undefined) {
      patch.releaseDate = normalizeReleaseDate(input.releaseDate);
    }

    if (input.steamAppId !== undefined) {
      patch.steamAppId = input.steamAppId;
    }

    if (input.headerImage !== undefined) {
      patch.headerImage = decodeHtmlEntities(input.headerImage).trim() || null;
    }

    if (input.customStoreUrl !== undefined) {
      patch.customStoreUrl = decodeHtmlEntities(input.customStoreUrl).trim() || null;
    }

    const [updated] = await db
      .update(simsPacks)
      .set(patch)
      .where(eq(simsPacks.id, id))
      .returning();

    if (!updated) {
      throw new NotFoundError('Sims pack', id);
    }

    await db
      .insert(dlcCatalog)
      .values({
        tag: updated.packCode,
        displayName: updated.name,
        packType: updated.packType,
      })
      .onConflictDoUpdate({
        target: dlcCatalog.tag,
        set: {
          displayName: updated.name,
          packType: updated.packType,
          updatedAt: now,
        },
      });

    return toPackDto(updated);
  } catch (error) {
    if (error instanceof NotFoundError) throw error;
    throw new DatabaseError('Failed to update Sims pack', error);
  }
}

export async function deleteSimsPack(id: number): Promise<{ deletedId: number; packCode: string }> {
  try {
    const [deleted] = await db
      .delete(simsPacks)
      .where(eq(simsPacks.id, id))
      .returning({
        id: simsPacks.id,
        packCode: simsPacks.packCode,
      });

    if (!deleted) {
      throw new NotFoundError('Sims pack', id);
    }

    await db.delete(dlcCatalog).where(eq(dlcCatalog.tag, deleted.packCode));

    return {
      deletedId: deleted.id,
      packCode: deleted.packCode,
    };
  } catch (error) {
    if (error instanceof NotFoundError) throw error;
    throw new DatabaseError('Failed to delete Sims pack', error);
  }
}

export async function deleteAllSimsPacks(): Promise<{ deletedCount: number; preservedManualCount: number }> {
  try {
    await db.delete(simsUnmappedDlcs);

    const manualRows = await db
      .select({ id: simsPacks.id })
      .from(simsPacks)
      .where(eq(simsPacks.syncSource, 'manual'));

    const deleted = await db
      .delete(simsPacks)
      .where(ne(simsPacks.syncSource, 'manual'))
      .returning({ id: simsPacks.id, packCode: simsPacks.packCode });

    const deletedPackCodes = deleted.map((row) => row.packCode);
    if (deletedPackCodes.length > 0) {
      await db
        .delete(dlcCatalog)
        .where(inArray(dlcCatalog.tag, deletedPackCodes));
    }

    return {
      deletedCount: deleted.length,
      preservedManualCount: manualRows.length,
    };
  } catch (error) {
    throw new DatabaseError('Failed to clear Sims pack catalog', error);
  }
}
