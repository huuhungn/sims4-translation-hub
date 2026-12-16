import assert from 'node:assert/strict';
import { readModuleSource } from '../tests/_lib/module-source';
import { readFileSync } from 'node:fs';
import type { NewSimsPack, SimsPack } from '../db/schema';
import {
  applyPackSyncProtection,
  hasSteamMetadata,
  parseEaStoreCategoryHtml,
  parseModdersReferencePackDataHtml,
  preserveExistingWhenMissing,
} from '../services/pack-sync.service';

const packSyncSource = readModuleSource('services/pack-sync.service.ts');
const packsExplorerSource = readModuleSource('components/packs/PacksExplorer.tsx');
const simsReferenceSource = readModuleSource('lib/sims-reference.ts');
const packOverridesSource = readFileSync('data/pack-overrides.json', 'utf8');
const unmappedMapRouteSource = readModuleSource('app/api/packs/unmapped/[id]/map/route.ts');
const packSyncRouteSource = readModuleSource('app/api/packs/sync/route.ts');

const moddersFixture = `
  Pack Group ID Number Name Release Date
  SP78 0x77 119 Lady Bridgerton’s Masquerade Ball Fashion Kit May 14, 2026
  SP79 0x78 120 Lady Bridgerton’s Masquerade Ballroom Kit May 14, 2026
  EP21 0x8D 141 Royalty & Legacy RL Feb 12, 2026
`;
const moddersRows = parseModdersReferencePackDataHtml(moddersFixture);
assert.equal(moddersRows.find((row) => row.packCode === 'SP78')?.groupId, '0x77');
assert.equal(moddersRows.find((row) => row.packCode === 'SP79')?.releaseDate, '2026-05-14');
assert.equal(moddersRows.find((row) => row.packCode === 'EP21')?.abbreviation, 'RL');

const eaStoreFixture = `
  <a href="/games/the-sims/the-sims-4/buy/addon/the-sims-4-lady-bridgertons-masquerade-ball-fashion-kit">
    <img src="/media/bridgerton-fashion.jpg" alt="Fashion kit art" />
    Kit Fashion & Style The Sims™ 4 Lady Bridgerton’s Masquerade Ball Fashion Kit $ 10 .95
  </a>
`;
const eaStoreRows = parseEaStoreCategoryHtml(
  eaStoreFixture,
  'https://www.ea.com/games/the-sims/the-sims-4/store/categories/kits',
  'kit',
  'Kits'
);
assert.equal(eaStoreRows[0]?.name, 'The Sims™ 4 Lady Bridgerton’s Masquerade Ball Fashion Kit');
assert.equal(eaStoreRows[0]?.imageUrl, 'https://www.ea.com/media/bridgerton-fashion.jpg');

// preserveExistingWhenMissing: `??` semantics, so only null and undefined fall back to the existing value.
const preserveCases: Array<[unknown, unknown, unknown]> = [
  ['next', 'old', 'next'],
  [null, 'old', 'old'],
  [undefined, 'old', 'old'],
  ['', 'old', ''],
  [0, 5, 0],
  [null, null, null],
  [undefined, null, null],
];
for (const [next, existing, expected] of preserveCases) {
  assert.equal(preserveExistingWhenMissing(next, existing), expected, `preserve(${String(next)}, ${String(existing)})`);
}

const hasSteamCases: Array<[unknown, boolean]> = [
  [null, false],
  [undefined, false],
  ['steam', false],
  [{}, false],
  [{ steam: null }, false],
  [{ steam: 0 }, false],
  [{ steam: {} }, true],
  [{ steam: { appid: 1 } }, true],
  [{ eaStore: { name: 'x' } }, false],
];
for (const [rawMetadata, expected] of hasSteamCases) {
  assert.equal(hasSteamMetadata({ rawMetadata } as Pick<SimsPack, 'rawMetadata'>), expected, JSON.stringify(rawMetadata));
}

// applyPackSyncProtection: one existing row per case, the incoming row, and the full resolved row.
const existingPack = {
  id: 7,
  packCode: 'EP01',
  packType: 'expansion',
  name: 'Get to Work (edited)',
  slug: 'get-to-work-edited',
  steamAppId: 1222670,
  releaseDate: '2015-03-31',
  headerImage: 'https://img/old-header.jpg',
  customStoreUrl: 'https://store/old',
  capsuleImage: 'https://img/old-capsule.jpg',
  description: 'Old description',
  priceFinal: 3999,
  priceCurrency: 'USD',
  syncSource: 'steam',
  rawMetadata: { steam: { appid: 1222670 } },
} as unknown as SimsPack;
const incomingPack: NewSimsPack = {
  packCode: 'EP01',
  packType: 'expansion',
  name: 'Get to Work',
  slug: 'get-to-work',
  steamAppId: null,
  releaseDate: null,
  headerImage: 'https://img/new-header.jpg',
  customStoreUrl: null,
  capsuleImage: undefined,
  description: 'New description',
  priceFinal: null,
  priceCurrency: null,
  syncSource: 'registry',
  rawMetadata: { registry: true },
};
const protectionCases: Array<{ label: string; existing: SimsPack; next: NewSimsPack; expected: NewSimsPack }> = [
  {
    label: 'missing incoming fields keep the existing value; Steam metadata kept when the incoming row has none',
    existing: existingPack,
    next: { ...incomingPack, headerImage: null, description: undefined },
    expected: {
      ...incomingPack,
      steamAppId: 1222670,
      releaseDate: '2015-03-31',
      headerImage: 'https://img/old-header.jpg',
      customStoreUrl: 'https://store/old',
      capsuleImage: 'https://img/old-capsule.jpg',
      description: 'Old description',
      priceFinal: 3999,
      priceCurrency: 'USD',
      syncSource: 'steam',
      rawMetadata: { steam: { appid: 1222670 } },
    },
  },
  {
    label: 'incoming Steam metadata wins over existing Steam metadata',
    existing: existingPack,
    next: { ...incomingPack, syncSource: 'steam', rawMetadata: { steam: { appid: 99 } } },
    expected: {
      ...incomingPack,
      steamAppId: 1222670,
      releaseDate: '2015-03-31',
      customStoreUrl: 'https://store/old',
      capsuleImage: 'https://img/old-capsule.jpg',
      priceFinal: 3999,
      priceCurrency: 'USD',
      syncSource: 'steam',
      rawMetadata: { steam: { appid: 99 } },
    },
  },
  {
    label: 'no Steam metadata on either side: incoming source wins, null metadata falls back to the existing',
    existing: { ...existingPack, syncSource: 'registry', rawMetadata: { registry: 'old' } } as SimsPack,
    next: { ...incomingPack, rawMetadata: null },
    expected: {
      ...incomingPack,
      steamAppId: 1222670,
      releaseDate: '2015-03-31',
      customStoreUrl: 'https://store/old',
      capsuleImage: 'https://img/old-capsule.jpg',
      priceFinal: 3999,
      priceCurrency: 'USD',
      syncSource: 'registry',
      rawMetadata: { registry: 'old' },
    },
  },
  {
    label: 'manual rows keep name, slug, Steam id, header image, store URL and source',
    existing: { ...existingPack, syncSource: 'manual', rawMetadata: null } as SimsPack,
    next: { ...incomingPack, steamAppId: 555, customStoreUrl: 'https://store/new' },
    expected: {
      ...incomingPack,
      name: 'Get to Work (edited)',
      slug: 'get-to-work-edited',
      steamAppId: 1222670,
      releaseDate: '2015-03-31',
      headerImage: 'https://img/old-header.jpg',
      customStoreUrl: 'https://store/old',
      capsuleImage: 'https://img/old-capsule.jpg',
      priceFinal: 3999,
      priceCurrency: 'USD',
      syncSource: 'manual',
      rawMetadata: { registry: true },
    },
  },
];
for (const { label, existing, next, expected } of protectionCases) {
  assert.deepEqual(applyPackSyncProtection(existing, next), expected, label);
}

assert.match(packSyncSource, /MODDERS_REFERENCE_PACK_DATA_URL/);
assert.match(packSyncSource, /EA_STORE_CATEGORY_URLS/);
assert.match(packSyncSource, /parseModdersReferencePackDataHtml/);
assert.match(packSyncSource, /parseEaStoreCategoryHtml/);
assert.match(packSyncSource, /includeEaStore/);
assert.match(packSyncSource, /includeModdersReference/);
assert.match(packSyncSource, /sourceCoverage/);
assert.match(packSyncSource, /sourceConflicts/);
assert.match(packSyncSource, /preservedFields/);
assert.match(packSyncSource, /const STEAM_FETCH_CONCURRENCY = 2/);
assert.match(packSyncSource, /STEAM_FETCH_RETRY_DELAYS_MS/);
assert.match(packSyncSource, /parseRetryAfterMs\(response\.headers\.get\('retry-after'\)\)/);
assert.match(packSyncSource, /response\.status !== 429/);
assert.match(packSyncSource, /const mappedSteamAppIds = new Set/);
assert.match(packSyncSource, /const visibleUnmappedSteamDlc = unmappedSteamDlc\.filter\(\(dlc\) => !mappedSteamAppIds\.has\(dlc\.steamAppId\)\)/);
assert.match(packSyncSource, /await saveUnmappedDlcs\(visibleUnmappedSteamDlc, syncedAt\)/);
assert.match(packSyncSource, /const matchedAndExcludedIds = \[\.\.\.new Set\(\[\.\.\.mappedSteamAppIds, \.\.\.EXCLUDED_STEAM_APP_IDS\]\)\]/);
assert.match(packSyncSource, /export async function deleteAllSimsPacks\(\): Promise<\{ deletedCount: number; preservedManualCount: number \}>/);
assert.match(packSyncSource, /where\(eq\(simsPacks\.syncSource, 'manual'\)\)/);
assert.match(packSyncSource, /where\(ne\(simsPacks\.syncSource, 'manual'\)\)/);
assert.match(packSyncSource, /preservedManualCount: manualRows\.length/);

assert.match(packSyncSource, /case when \$\{simsPacks\.syncSource\} = 'manual' then \$\{simsPacks\.headerImage\} else coalesce\(excluded\.header_image, \$\{simsPacks\.headerImage\}\) end/);
assert.match(packSyncSource, /case when \$\{simsPacks\.syncSource\} = 'manual' then \$\{simsPacks\.customStoreUrl\} else excluded\.custom_store_url end/);
assert.match(packSyncSource, /coalesce\(excluded\.capsule_image, \$\{simsPacks\.capsuleImage\}\)/);
assert.match(packSyncSource, /coalesce\(excluded\.description, \$\{simsPacks\.description\}\)/);
assert.match(packSyncSource, /coalesce\(excluded\.price_final, \$\{simsPacks\.priceFinal\}\)/);
assert.match(packSyncSource, /coalesce\(excluded\.price_currency, \$\{simsPacks\.priceCurrency\}\)/);
assert.match(packSyncSource, /slug:\s*sql`case when \$\{simsPacks\.syncSource\} = 'manual' then \$\{simsPacks\.slug\} else excluded\.slug end`/);
assert.doesNotMatch(packSyncSource, /steamAppId:\s*sql`excluded\.steam_app_id`/);

assert.match(packsExplorerSource, /\[pack\.headerImage, pack\.capsuleImage\]/);
assert.match(packsExplorerSource, /const artworkKey = artworkCandidates\.join/);
assert.match(packsExplorerSource, /const artworkUrl = artworkCandidates\[artworkIndex\] \?\? null/);
assert.match(packsExplorerSource, /setArtworkState\(\(current\) =>/);
assert.match(packsExplorerSource, /unoptimized/);
assert.match(packsExplorerSource, /function extractErrorDetailsMessage/);
assert.match(packsExplorerSource, /payload\?\.error\?\.details/);
assert.match(packsExplorerSource, /function PackSyncDetailPanel/);
assert.match(packsExplorerSource, /Chi tiết đồng bộ/);
assert.match(packsExplorerSource, /Độ phủ nguồn/);
assert.match(packsExplorerSource, /Xung đột nguồn/);
assert.match(packsExplorerSource, /Trường thủ công được giữ/);
assert.match(packsExplorerSource, /Xem trước đồng bộ/);
assert.match(packsExplorerSource, /Áp dụng đồng bộ đã xem trước/);
assert.match(packsExplorerSource, /label: 'đã cập nhật'/);
assert.match(packsExplorerSource, /label: 'đã thêm'/);
assert.match(packsExplorerSource, /Pack \{group\.label\}/);
assert.match(packsExplorerSource, /lastSyncResult/);
assert.match(packsExplorerSource, /Đặt lại pack đã đồng bộ/);
assert.match(packsExplorerSource, /dòng thủ công, gồm cả ảnh đã tải lên, sẽ được giữ lại/);
assert.match(packsExplorerSource, /Đã giữ \$\{payload\.data\?\.preservedManualCount \?\? 0\} dòng thủ công, gồm cả ảnh đã tải lên/);

assert.match(simsReferenceSource, /SP78 - Lady Bridgerton’s Masquerade Ball Fashion Kit/);
assert.match(simsReferenceSource, /SP79 - Lady Bridgerton’s Masquerade Ballroom Kit/);
assert.match(simsReferenceSource, /EC06 - Lady Bridgerton’s Masquerade Ball Digital Content/);
assert.match(packOverridesSource, /"packCode": "SP78"[\s\S]*"steamAppId": 4429510/);
assert.match(packOverridesSource, /"packCode": "SP79"[\s\S]*"steamAppId": 4429520/);
assert.match(packOverridesSource, /"packCode": "EC06"[\s\S]*"steamAppId": 4429590/);
assert.match(unmappedMapRouteSource, /where\(eq\(simsUnmappedDlcs\.steamAppId, dlc\.steamAppId\)\)/);
assert.match(unmappedMapRouteSource, /case when \$\{simsPacks\.syncSource\} = 'manual' then \$\{simsPacks\.name\} else \$\{resolvedName\} end/);
assert.match(unmappedMapRouteSource, /case when \$\{simsPacks\.syncSource\} = 'manual' then coalesce\(\$\{simsPacks\.steamAppId\}, \$\{dlc\.steamAppId\}\) else \$\{dlc\.steamAppId\} end/);
assert.match(unmappedMapRouteSource, /case when \$\{simsPacks\.syncSource\} = 'manual' then coalesce\(\$\{simsPacks\.headerImage\}, \$\{dlc\.headerImage\}\) else \$\{dlc\.headerImage\} end/);
assert.doesNotMatch(unmappedMapRouteSource, /headerImage: dlc\.headerImage,\s*syncSource: 'manual',\s*updatedAt/s);
assert.match(packSyncRouteSource, /includeEaStore/);
assert.match(packSyncRouteSource, /includeModdersReference/);
assert.match(packSyncRouteSource, /previewOnly/);

console.log('pack sync safety tests passed');
