import { and, asc, count, desc, eq, ilike, inArray, ne, or, sql, type SQL } from 'drizzle-orm';
import { db } from '@/db';
import { dlcCatalog, simsPacks, simsPackTypeEnum, simsUnmappedDlcs, type NewSimsPack, type SimsPack, type SimsPackType } from '@/db/schema';
import packOverridesJson from '@/data/pack-overrides.json';
import { SIMS_PACK_REGISTRY, type SimsPackRegistryEntry } from '@/data/sims-packs.registry';
import { containsPattern } from '@/lib/like-pattern';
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
const MODDERS_REFERENCE_PACK_DATA_URL = 'https://thesims4moddersreference.org/reference/pack_data/';
const EA_STORE_CATEGORY_URLS: Array<{ sourceUrl: string; packType: SimsPackType; categoryLabel: string }> = [
  {
    sourceUrl: 'https://www.ea.com/games/the-sims/the-sims-4/store/categories/expansion-packs',
    packType: 'expansion',
    categoryLabel: 'Expansion Packs',
  },
  {
    sourceUrl: 'https://www.ea.com/games/the-sims/the-sims-4/store/categories/game-packs',
    packType: 'game_pack',
    categoryLabel: 'Game Packs',
  },
  {
    sourceUrl: 'https://www.ea.com/games/the-sims/the-sims-4/store/categories/stuff-packs',
    packType: 'stuff_pack',
    categoryLabel: 'Stuff Packs',
  },
  {
    sourceUrl: 'https://www.ea.com/games/the-sims/the-sims-4/store/categories/kits',
    packType: 'kit',
    categoryLabel: 'Kits',
  },
];
const EXTERNAL_SOURCE_TIMEOUT_MS = 8000;
const STEAM_FETCH_CONCURRENCY = 2;
const STEAM_FETCH_RETRY_DELAYS_MS = [1500, 4000, 8000];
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

type PackMetadataSource = 'registry' | 'override' | 'steam' | 'modders_reference' | 'ea_store' | 'manual';

export type PackSyncPreservedField = {
  packCode: string;
  field: string;
  source: PackMetadataSource | string;
  reason: 'manual_row' | 'existing_value';
};

export type PackSourceCoverage = {
  source: PackMetadataSource | 'ea_dlc_unlocker';
  status: 'ok' | 'skipped' | 'failed';
  fetchedCount: number;
  matchedCount: number;
  sourceUrl?: string;
  message?: string;
};

export type PackSourceConflict = {
  source: PackMetadataSource | string;
  field: string;
  reason: string;
  packCode?: string;
  title?: string;
  sourceUrl?: string;
  existingValue?: string | number | null;
  incomingValue?: string | number | null;
};

export type ModdersReferencePack = {
  packCode: string;
  groupId: string;
  number: number;
  name: string;
  abbreviation: string | null;
  releaseDate: string | null;
  sourceUrl: string;
};

export type EaStoreProduct = {
  name: string;
  normalizedName: string;
  packType: SimsPackType;
  categoryLabel: string;
  productUrl: string;
  imageUrl: string | null;
  imageAlt: string | null;
  sourceUrl: string;
};

type PackExternalSources = {
  moddersByCode: Map<string, ModdersReferencePack>;
  eaByCode: Map<string, EaStoreProduct>;
  coverage: PackSourceCoverage[];
  conflicts: PackSourceConflict[];
};

export const SIMS_PACK_TYPES = simsPackTypeEnum.enumValues;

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
  fieldSources?: Record<string, string>;
  sourceLabels?: string[];
  preservedFields?: PackSyncPreservedField[];
};

export type PackSyncResult = {
  insertedCount: number;
  updatedCount: number;
  unchangedCount: number;
  insertedPacks: PackSyncPackChange[];
  updatedPacks: PackSyncPackChange[];
  unmappedSteamDlc: UnmappedSteamDlc[];
  failedFetches: FailedSteamFetch[];
  sourceCoverage: PackSourceCoverage[];
  sourceConflicts: PackSourceConflict[];
  preservedFields: PackSyncPreservedField[];
  syncedAt: string;
};

function comparePackCodes(left: string, right: string): number {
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

  const steamMatch = raw.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s*(\d{4})$/);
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

function htmlToPlainText(value: string): string {
  return decodeHtmlEntities(value)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|th|td|h[1-6]|a)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\u00a0/g, ' ')
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

function absolutizeUrl(value: string, baseUrl: string): string {
  try {
    return new URL(value, baseUrl).toString();
  } catch {
    return value;
  }
}

async function fetchTextWithTimeout(url: string, timeoutMs = EXTERNAL_SOURCE_TIMEOUT_MS): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      cache: 'no-store',
      signal: controller.signal,
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'User-Agent': 'sims4-translation-hub/pack-sync',
      },
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(seconds * 1000, 15000);
  }

  const dateMs = Date.parse(value);
  if (Number.isFinite(dateMs)) {
    return Math.min(Math.max(0, dateMs - Date.now()), 15000);
  }

  return null;
}

function normalizeModdersPackCode(value: string): string {
  const raw = value.trim().toUpperCase();
  return raw === 'BG' ? 'BASE_GAME' : raw;
}

function splitModdersNameAndAbbreviation(value: string): { name: string; abbreviation: string | null } {
  const raw = value.replace(/\s+/g, ' ').trim();
  const abbreviationMatch = raw.match(/\s+([A-Z][A-Z0-9]{0,6}(?:\s*\/\s*[A-Z][A-Z0-9]{0,6})?)$/);
  if (!abbreviationMatch) {
    return { name: raw, abbreviation: null };
  }

  const abbreviation = abbreviationMatch[1].replace(/\s+/g, ' ').trim();
  const name = raw.slice(0, abbreviationMatch.index).trim();
  return { name: name || raw, abbreviation: name ? abbreviation : null };
}

export function parseModdersReferencePackDataHtml(html: string, sourceUrl = MODDERS_REFERENCE_PACK_DATA_URL): ModdersReferencePack[] {
  const tableRows: ModdersReferencePack[] = [];
  const tableRowPattern = /<tr>\s*<td>(BG|EP\d{2}|GP\d{2}|SP\d{2}|FP\d{2}|EC\d{2})<\/td>\s*<td>(0x[0-9a-fA-F]+)<\/td>\s*<td>(\d+)<\/td>\s*<td>([\s\S]*?)<\/td>\s*<td>([\s\S]*?)<\/td>\s*<td>([\s\S]*?)<\/td>/gi;
  const seenTableRows = new Set<string>();
  for (const match of html.matchAll(tableRowPattern)) {
    const [, rawPackCode, groupId, numberText, nameCell, abbreviationCell, releaseDateCell] = match;
    const packCode = normalizeModdersPackCode(rawPackCode);
    if (seenTableRows.has(packCode)) continue;
    seenTableRows.add(packCode);

    tableRows.push({
      packCode,
      groupId,
      number: Number(numberText),
      name: htmlToPlainText(nameCell).replace(/\n+/g, ' ').trim(),
      abbreviation: htmlToPlainText(abbreviationCell).replace(/\n+/g, ' ').trim() || null,
      releaseDate: normalizeReleaseDate(htmlToPlainText(releaseDateCell).replace(/\n+/g, ' ').trim()),
      sourceUrl,
    });
  }

  if (tableRows.length > 0) {
    return tableRows;
  }

  const plainText = htmlToPlainText(html);
  const datePattern = '(Jan|January|Feb|February|Mar|March|Apr|April|May|Jun|June|Jul|July|Aug|August|Sep|Sept|September|Oct|October|Nov|November|Dec|December)\\.?\\s+\\d{1,2},?\\s+\\d{4}';
  const rowPattern = new RegExp(`\\b(BG|EP\\d{2}|GP\\d{2}|SP\\d{2}|FP\\d{2}|EC\\d{2})\\s+(0x[0-9a-fA-F]+)\\s+(\\d+)\\s+([^\\n]+?)\\s+(${datePattern})\\b`, 'g');
  const rows: ModdersReferencePack[] = [];
  const seen = new Set<string>();

  for (const match of plainText.matchAll(rowPattern)) {
    const [, rawPackCode, groupId, numberText, rawName, releaseDateText] = match;
    const packCode = normalizeModdersPackCode(rawPackCode);
    if (seen.has(packCode)) continue;
    seen.add(packCode);

    const { name, abbreviation } = splitModdersNameAndAbbreviation(rawName);
    rows.push({
      packCode,
      groupId,
      number: Number(numberText),
      name,
      abbreviation,
      releaseDate: normalizeReleaseDate(releaseDateText),
      sourceUrl,
    });
  }

  return rows;
}

function stripPriceFromEaText(value: string): string {
  return value
    .replace(/(?:[$€£¥₩]\s*)?\d[\d\s.,]*(?:₫|[$€£¥₩])?\s*$/g, '')
    .replace(/\bFree\b$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractEaProductName(value: string): string | null {
  const text = stripPriceFromEaText(decodeHtmlEntities(value));
  const match = text.match(/The Sims(?:\u2122|™|Â®|\u00ae)?\s*4\s+(.+)$/i);
  if (!match) return null;
  return ensureSimsBrandName(match[1]).trim();
}

export function parseEaStoreCategoryHtml(
  html: string,
  sourceUrl: string,
  packType: SimsPackType,
  categoryLabel: string
): EaStoreProduct[] {
  const products: EaStoreProduct[] = [];
  const seen = new Set<string>();
  const anchorPattern = /<a\b[^>]*href=["']([^"']*\/games\/the-sims\/the-sims-4\/buy\/addon\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;

  for (const match of html.matchAll(anchorPattern)) {
    const [, href, body] = match;
    const text = htmlToPlainText(body).replace(/\n+/g, ' ').trim();
    const name = extractEaProductName(text);
    if (!name) continue;

    const productUrl = absolutizeUrl(href, sourceUrl);
    const normalizedName = normalizePackMatchText(name);
    const key = `${packType}:${normalizedName}:${productUrl}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const imageMatch = body.match(/<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/i);
    const altMatch = body.match(/<img\b[^>]*\balt=["']([^"']*)["'][^>]*>/i);
    products.push({
      name,
      normalizedName,
      packType,
      categoryLabel,
      productUrl,
      imageUrl: imageMatch?.[1] ? absolutizeUrl(decodeHtmlEntities(imageMatch[1]), sourceUrl) : null,
      imageAlt: altMatch?.[1] ? decodeHtmlEntities(altMatch[1]).trim() || null : null,
      sourceUrl,
    });
  }

  return products;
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
  let lastStatus: number | null = null;
  for (let attempt = 0; attempt <= STEAM_FETCH_RETRY_DELAYS_MS.length; attempt += 1) {
    const response = await fetch(buildSteamUrl(appId), {
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'sims4-translation-hub/pack-sync',
      },
    });

    if (response.ok) {
      const payload = (await response.json()) as SteamAppResponse;
      const node = payload[String(appId)];
      if (!node?.success || !node.data) return null;
      return node.data;
    }

    lastStatus = response.status;
    if (response.status !== 429 || attempt >= STEAM_FETCH_RETRY_DELAYS_MS.length) {
      throw new Error(`Steam appdetails returned HTTP ${response.status}`);
    }

    const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'));
    await sleep(retryAfterMs ?? STEAM_FETCH_RETRY_DELAYS_MS[attempt]);
  }

  throw new Error(`Steam appdetails returned HTTP ${lastStatus ?? 'unknown'}`);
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

async function fetchModdersReferencePacks(): Promise<ModdersReferencePack[]> {
  const html = await fetchTextWithTimeout(MODDERS_REFERENCE_PACK_DATA_URL);
  return parseModdersReferencePackDataHtml(html, MODDERS_REFERENCE_PACK_DATA_URL);
}

async function fetchEaStoreProducts(): Promise<EaStoreProduct[]> {
  const products: EaStoreProduct[] = [];
  await runWithConcurrency(EA_STORE_CATEGORY_URLS, 2, async (category) => {
    const html = await fetchTextWithTimeout(category.sourceUrl);
    products.push(...parseEaStoreCategoryHtml(html, category.sourceUrl, category.packType, category.categoryLabel));
  });
  return products;
}

function resolveEaStoreProducts(
  products: EaStoreProduct[],
  registry: SimsPackRegistryEntry[],
  conflicts: PackSourceConflict[]
): Map<string, EaStoreProduct> {
  const aliasMap = buildAliasMap(registry);
  const byCode = new Map<string, EaStoreProduct>();

  for (const product of products) {
    const registryEntry = aliasMap.get(product.normalizedName);
    if (!registryEntry) {
      conflicts.push({
        source: 'ea_store',
        field: 'packCode',
        reason: 'No high-confidence pack-code match. EA Store is not used as an identity source.',
        title: product.name,
        sourceUrl: product.productUrl,
      });
      continue;
    }

    if (registryEntry.packType !== product.packType) {
      conflicts.push({
        source: 'ea_store',
        field: 'packType',
        reason: 'EA Store category did not match the local registry type.',
        packCode: registryEntry.packCode,
        title: product.name,
        sourceUrl: product.productUrl,
        existingValue: registryEntry.packType,
        incomingValue: product.packType,
      });
      continue;
    }

    if (byCode.has(registryEntry.packCode)) {
      conflicts.push({
        source: 'ea_store',
        field: 'packCode',
        reason: 'Multiple EA Store products matched the same pack code; keeping the first confident match.',
        packCode: registryEntry.packCode,
        title: product.name,
        sourceUrl: product.productUrl,
      });
      continue;
    }

    byCode.set(registryEntry.packCode, product);
  }

  return byCode;
}

async function fetchExternalPackSources(options: {
  includeEaStore?: boolean;
  includeModdersReference?: boolean;
  registry: SimsPackRegistryEntry[];
}): Promise<PackExternalSources> {
  const conflicts: PackSourceConflict[] = [];
  const coverage: PackSourceCoverage[] = [];
  const moddersByCode = new Map<string, ModdersReferencePack>();
  const eaByCode = new Map<string, EaStoreProduct>();

  if (options.includeModdersReference === false) {
    coverage.push({
      source: 'modders_reference',
      status: 'skipped',
      fetchedCount: 0,
      matchedCount: 0,
      sourceUrl: MODDERS_REFERENCE_PACK_DATA_URL,
      message: 'Disabled by request.',
    });
  } else {
    try {
      const rows = await fetchModdersReferencePacks();
      for (const row of rows) {
        moddersByCode.set(row.packCode, row);
      }
      const registryCodes = new Set(options.registry.map((entry) => entry.packCode));
      coverage.push({
        source: 'modders_reference',
        status: 'ok',
        fetchedCount: rows.length,
        matchedCount: rows.filter((row) => registryCodes.has(row.packCode)).length,
        sourceUrl: MODDERS_REFERENCE_PACK_DATA_URL,
      });
    } catch (error) {
      coverage.push({
        source: 'modders_reference',
        status: 'failed',
        fetchedCount: 0,
        matchedCount: 0,
        sourceUrl: MODDERS_REFERENCE_PACK_DATA_URL,
        message: error instanceof Error ? error.message : 'Failed to fetch Modders Reference pack data.',
      });
    }
  }

  if (options.includeEaStore === false) {
    coverage.push({
      source: 'ea_store',
      status: 'skipped',
      fetchedCount: 0,
      matchedCount: 0,
      message: 'Disabled by request.',
    });
  } else {
    try {
      const products = await fetchEaStoreProducts();
      const resolved = resolveEaStoreProducts(products, options.registry, conflicts);
      for (const [packCode, product] of resolved) {
        eaByCode.set(packCode, product);
      }
      coverage.push({
        source: 'ea_store',
        status: 'ok',
        fetchedCount: products.length,
        matchedCount: resolved.size,
        message: `${EA_STORE_CATEGORY_URLS.length} category pages checked.`,
      });
    } catch (error) {
      coverage.push({
        source: 'ea_store',
        status: 'failed',
        fetchedCount: 0,
        matchedCount: 0,
        message: error instanceof Error ? error.message : 'Failed to fetch EA Store category data.',
      });
    }
  }

  return { moddersByCode, eaByCode, coverage, conflicts };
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
    const sourceLabels = [
      'registry',
      override ? 'override' : null,
      steam ? 'steam' : null,
    ].filter((source): source is string => Boolean(source));
    const fieldSources: Record<string, string> = {
      packType: override?.packType ? 'override' : 'registry',
      name: override?.name ? 'override' : steam?.name ? 'steam' : 'registry',
      slug: 'registry',
      steamAppId: override?.steamAppId ? 'override' : steam?.steam_appid ? 'steam' : entry.steamAppId ? 'registry' : 'registry',
      releaseDate: hasOverrideReleaseDate ? 'override' : steam?.release_date ? 'steam' : 'registry',
      headerImage: override?.headerImage ? 'override' : steam?.header_image ? 'steam' : 'registry',
      customStoreUrl: override?.customStoreUrl ? 'override' : 'registry',
      capsuleImage: steam?.capsule_image || steam?.capsule_imagev5 ? 'steam' : 'registry',
      description: override?.description ? 'override' : steam?.short_description || steam?.about_the_game || steam?.detailed_description ? 'steam' : 'registry',
      priceFinal: steam?.price_overview?.final ? 'steam' : 'registry',
      priceCurrency: steam?.price_overview?.currency ? 'steam' : 'registry',
      themeColor: override?.themeColor ? 'override' : 'registry',
    };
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
      rawMetadata: { steam: steam ?? null, override: override ?? null, sourceLabels, fieldSources },
      lastSyncedAt: syncedAt,
      updatedAt: syncedAt,
    } satisfies NewSimsPack;
  });

  return {
    rows,
    unmappedSteamDlc: unmappedSteamDlc.filter((item) => !matchedSteamAppIds.has(item.steamAppId)),
  };
}

function metadataObject(row: Pick<SimsPack | NewSimsPack, 'rawMetadata'>): Record<string, unknown> {
  const metadata = row.rawMetadata;
  return metadata && typeof metadata === 'object' && !Array.isArray(metadata)
    ? { ...(metadata as Record<string, unknown>) }
    : {};
}

function getMetadataStringArray(metadata: Record<string, unknown>, key: string): string[] {
  const value = metadata[key];
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function getFieldSourceMap(metadata: Record<string, unknown>): Record<string, string> {
  const value = metadata.fieldSources;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
  );
}

function setPackMetadataSource(row: NewSimsPack, source: PackMetadataSource, data: unknown): NewSimsPack {
  const metadata = metadataObject(row);
  const sourceLabels = new Set(getMetadataStringArray(metadata, 'sourceLabels'));
  sourceLabels.add(source);
  metadata[source] = data ?? null;
  metadata.sourceLabels = [...sourceLabels];
  return { ...row, rawMetadata: metadata };
}

function setPackFieldSource(row: NewSimsPack, field: string, source: PackMetadataSource): NewSimsPack {
  const metadata = metadataObject(row);
  const fieldSources = getFieldSourceMap(metadata);
  fieldSources[field] = source;
  metadata.fieldSources = fieldSources;
  return { ...row, rawMetadata: metadata };
}

function getPackSourceLabels(row: NewSimsPack | SimsPack): string[] {
  const metadata = metadataObject(row);
  return getMetadataStringArray(metadata, 'sourceLabels');
}

function getPackFieldSources(row: NewSimsPack | SimsPack): Record<string, string> {
  return getFieldSourceMap(metadataObject(row));
}

function applyExternalSourceMetadata(row: NewSimsPack, sources: PackExternalSources): NewSimsPack {
  let next = row;
  const modders = sources.moddersByCode.get(row.packCode);
  const eaStore = sources.eaByCode.get(row.packCode);

  if (modders) {
    next = setPackMetadataSource(next, 'modders_reference', modders);
    if (!next.releaseDate && modders.releaseDate) {
      next = {
        ...next,
        releaseDate: modders.releaseDate,
      };
      next = setPackFieldSource(next, 'releaseDate', 'modders_reference');
    } else if (next.releaseDate && modders.releaseDate && next.releaseDate !== modders.releaseDate) {
      sources.conflicts.push({
        source: 'modders_reference',
        field: 'releaseDate',
        reason: 'Modders Reference release date differs from the current resolved pack row; keeping existing value.',
        packCode: row.packCode,
        sourceUrl: modders.sourceUrl,
        existingValue: next.releaseDate,
        incomingValue: modders.releaseDate,
      });
    }
  }

  if (eaStore) {
    next = setPackMetadataSource(next, 'ea_store', eaStore);
    if (!next.customStoreUrl) {
      next = {
        ...next,
        customStoreUrl: eaStore.productUrl,
      };
      next = setPackFieldSource(next, 'customStoreUrl', 'ea_store');
    } else if (next.customStoreUrl !== eaStore.productUrl) {
      sources.conflicts.push({
        source: 'ea_store',
        field: 'customStoreUrl',
        reason: 'EA Store URL differs from the current custom/store URL; keeping existing value.',
        packCode: row.packCode,
        title: eaStore.name,
        sourceUrl: eaStore.productUrl,
        existingValue: next.customStoreUrl,
        incomingValue: eaStore.productUrl,
      });
    }

    if (!next.headerImage && eaStore.imageUrl) {
      next = {
        ...next,
        headerImage: eaStore.imageUrl,
      };
      next = setPackFieldSource(next, 'headerImage', 'ea_store');
    }

    const currentNameKey = normalizePackMatchText(next.name);
    if (eaStore.normalizedName !== currentNameKey) {
      sources.conflicts.push({
        source: 'ea_store',
        field: 'name',
        reason: 'EA Store display name differs from the current registry/Steam name; keeping current identity label.',
        packCode: row.packCode,
        title: eaStore.name,
        sourceUrl: eaStore.productUrl,
        existingValue: next.name,
        incomingValue: eaStore.name,
      });
    }
  }

  const labels = getPackSourceLabels(next).filter((source) => source !== 'registry');
  const syncSource = labels.length > 0 ? labels.join('+') : (next.syncSource ?? 'seed');
  return {
    ...next,
    syncSource,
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

export function preserveExistingWhenMissing<TValue>(nextValue: TValue | null | undefined, existingValue: TValue | null): TValue | null | undefined {
  return nextValue ?? existingValue;
}

export function hasSteamMetadata(row: Pick<SimsPack | NewSimsPack, 'rawMetadata'>): boolean {
  const metadata = row.rawMetadata;
  if (!metadata || typeof metadata !== 'object') return false;
  return Boolean((metadata as { steam?: unknown }).steam);
}

export function applyPackSyncProtection(existing: SimsPack, next: NewSimsPack): NewSimsPack {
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

function collectPreservedFields(existing: SimsPack, incoming: NewSimsPack, resolved: NewSimsPack): PackSyncPreservedField[] {
  const preserved: PackSyncPreservedField[] = [];
  const incomingFieldSources = getPackFieldSources(incoming);
  const checkFields: Array<keyof Pick<NewSimsPack, 'name' | 'slug' | 'steamAppId' | 'headerImage' | 'customStoreUrl'>> = [
    'name',
    'slug',
    'steamAppId',
    'headerImage',
    'customStoreUrl',
  ];

  for (const field of checkFields) {
    const incomingValue = incoming[field] ?? null;
    const resolvedValue = resolved[field] ?? null;
    const existingValue = existing[field] ?? null;
    if (incomingValue !== null && incomingValue !== existingValue && resolvedValue === existingValue) {
      preserved.push({
        packCode: existing.packCode,
        field,
        source: incomingFieldSources[field] ?? 'registry',
        reason: existing.syncSource === 'manual' ? 'manual_row' : 'existing_value',
      });
    }
  }

  return preserved;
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

export async function syncSimsPacks(options: {
  dryRun?: boolean;
  previewOnly?: boolean;
  includeSteam?: boolean;
  includeEaStore?: boolean;
  includeModdersReference?: boolean;
} = {}): Promise<PackSyncResult> {
  const syncedAt = new Date();

  try {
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

    const steamResult = options.includeSteam === false
      ? { detailsByAppId: new Map<number, SteamAppDetails>(), failedFetches: [] as FailedSteamFetch[] }
      : await fetchSteamDlcCatalog();
    const externalSources = await fetchExternalPackSources({
      includeEaStore: options.includeEaStore,
      includeModdersReference: options.includeModdersReference,
      registry: extendedRegistry,
    });

    const sourceCoverage: PackSourceCoverage[] = [
      {
        source: 'steam',
        status: options.includeSteam === false ? 'skipped' : steamResult.detailsByAppId.size > 0 ? 'ok' : 'failed',
        fetchedCount: steamResult.detailsByAppId.size,
        matchedCount: 0,
        sourceUrl: STEAM_APPDETAILS_URL,
        message: options.includeSteam === false ? 'Disabled by request.' : steamResult.failedFetches.length > 0 ? `${steamResult.failedFetches.length} Steam fetch warning(s).` : undefined,
      },
      {
        source: 'ea_dlc_unlocker',
        status: 'ok',
        fetchedCount: localPacks.length,
        matchedCount: localPacks.filter((pack) => Boolean(pack.packCode)).length,
        message: 'Local EA DLC Unlocker config used only to extend missing local pack-code identities.',
      },
      ...externalSources.coverage,
    ];

    const { rows, unmappedSteamDlc } = buildPackRows(steamResult.detailsByAppId, syncedAt, extendedRegistry);
    const enrichedRows = rows.map((row) => applyExternalSourceMetadata(row, externalSources));
    sourceCoverage[0] = {
      ...sourceCoverage[0],
      matchedCount: enrichedRows.filter((row) => metadataObject(row).steam).length,
    };
    const externalRowsByCode = new Map(enrichedRows.map((row) => [row.packCode, row]));
    const existingRows = await db.select().from(simsPacks);
    const existingByCode = new Map(existingRows.map((row) => [row.packCode, row]));
    const preservedFields: PackSyncPreservedField[] = [];
    const protectedRows = enrichedRows.map((row) => {
      const existing = existingByCode.get(row.packCode);
      if (!existing) return row;
      const protectedRow = applyPackSyncProtection(existing, row);
      preservedFields.push(...collectPreservedFields(existing, row, protectedRow));
      return protectedRow;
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
          fieldSources: getPackFieldSources(row),
          sourceLabels: getPackSourceLabels(row),
        });
      } else if (packsEqual(existing, row)) {
        unchangedCount += 1;
      } else {
        const changedFields = changedPackFields(existing, row);
        updatedCount += 1;
        updatedPacks.push({
          packCode: row.packCode,
          name: row.name,
          changedFields,
          fieldSources: getPackFieldSources(externalRowsByCode.get(row.packCode) ?? row),
          sourceLabels: getPackSourceLabels(externalRowsByCode.get(row.packCode) ?? row),
          preservedFields: preservedFields.filter((field) => field.packCode === row.packCode),
        });
      }
    }

    if (!options.dryRun && !options.previewOnly && protectedRows.length > 0) {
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
      sourceCoverage,
      sourceConflicts: externalSources.conflicts,
      preservedFields,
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
      const pattern = containsPattern(q);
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
