import { PACK_OPTIONS } from '@/lib/sims-reference';

export type SimsPackRegistryType =
  | 'base_game'
  | 'expansion'
  | 'game_pack'
  | 'stuff_pack'
  | 'kit'
  | 'creator_kit'
  | 'extra_content'
  | 'unknown';

export type SimsPackRegistryEntry = {
  packCode: string;
  packType: SimsPackRegistryType;
  name: string;
  slug: string;
  aliases: string[];
  steamAppId?: number;
  themeColor: string;
};

const PACK_TYPE_THEME: Record<SimsPackRegistryType, string> = {
  base_game: '#22C55E',
  expansion: '#0EA5E9',
  game_pack: '#6366F1',
  stuff_pack: '#F59E0B',
  kit: '#D946EF',
  creator_kit: '#A855F7',
  extra_content: '#14B8A6',
  unknown: '#64748B',
};

const STUFF_PACK_CODE_OVERRIDES = new Set([
  'SP46', // Home Chef Hustle
  'SP49', // Crystal Creations
]);

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function getPackName(label: string, packCode: string): string {
  const prefix = `${packCode} - `;
  return label.startsWith(prefix) ? label.slice(prefix.length).trim() : label.trim();
}

function inferPackType(packCode: string, name: string): SimsPackRegistryType {
  if (packCode === 'BASE_GAME') return 'base_game';
  if (packCode.startsWith('EP')) return 'expansion';
  if (packCode.startsWith('GP')) return 'game_pack';
  if (packCode.startsWith('FP') || packCode.startsWith('EC')) return 'extra_content';

  if (packCode.startsWith('SP')) {
    const numericPart = Number.parseInt(packCode.slice(2), 10);
    const normalizedName = name.toLowerCase();
    if (normalizedName.includes('creator kit')) return 'creator_kit';
    if (normalizedName.includes(' kit')) return 'kit';
    if (normalizedName.includes(' stuff')) return 'stuff_pack';
    if (STUFF_PACK_CODE_OVERRIDES.has(packCode)) return 'stuff_pack';
    if (Number.isFinite(numericPart) && numericPart > 0 && numericPart <= 18) return 'stuff_pack';
    return 'kit';
  }

  return 'unknown';
}

function typeSuffix(packType: SimsPackRegistryType): string | null {
  switch (packType) {
    case 'expansion':
      return 'Expansion Pack';
    case 'game_pack':
      return 'Game Pack';
    case 'stuff_pack':
      return 'Stuff Pack';
    case 'kit':
      return 'Kit';
    case 'creator_kit':
      return 'Creator Kit';
    case 'extra_content':
      return 'Extra Content';
    default:
      return null;
  }
}

function uniqueAliases(values: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const aliases: string[] = [];

  for (const value of values) {
    const alias = value?.trim();
    if (!alias) continue;
    const key = alias.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    aliases.push(alias);
  }

  return aliases;
}

function buildAliases(packCode: string, label: string, name: string, packType: SimsPackRegistryType): string[] {
  const suffix = typeSuffix(packType);
  return uniqueAliases([
    label,
    packCode,
    name,
    `The Sims 4 ${name}`,
    `The Sims™ 4 ${name}`,
    suffix && name.toLowerCase().endsWith(suffix.toLowerCase()) ? null : suffix ? `${name} ${suffix}` : null,
    suffix ? `The Sims 4 ${name} ${suffix}` : null,
    suffix ? `The Sims™ 4 ${name} ${suffix}` : null,
    packCode === 'BASE_GAME' ? 'The Sims 4' : null,
    packCode === 'BASE_GAME' ? 'The Sims™ 4' : null,
  ]);
}

export const SIMS_PACK_REGISTRY: SimsPackRegistryEntry[] = PACK_OPTIONS.map((option) => {
  const name = getPackName(option.label, option.tag);
  const packType = inferPackType(option.tag, name);
  return {
    packCode: option.tag,
    packType,
    name,
    slug: slugify(option.tag === 'BASE_GAME' ? 'base-game' : `${option.tag}-${name}`),
    aliases: buildAliases(option.tag, option.label, name, packType),
    themeColor: PACK_TYPE_THEME[packType],
  };
});

export const SIMS_PACK_REGISTRY_BY_CODE = new Map(SIMS_PACK_REGISTRY.map((entry) => [entry.packCode, entry]));
