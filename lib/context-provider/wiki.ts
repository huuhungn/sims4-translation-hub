import { createHash } from 'node:crypto';

export const SIMS_FANDOM_API_URL = 'https://sims.fandom.com/api.php';
export const SIMS_FANDOM_PAGE_BASE_URL = 'https://sims.fandom.com/wiki/';
export const DEFAULT_WIKI_DELTA_SINCE = '2026-04-20T00:57:05Z';

export type ContextKind =
  | 'character'
  | 'world'
  | 'lore'
  | 'pack'
  | 'gameplay'
  | 'object'
  | 'unknown';

export type WikiImportMode = 'full_snapshot' | 'delta_merge';

export interface ContextSourceMetadata {
  pageId?: number | null;
  revisionId?: number | null;
  revisionTimestamp?: string | null;
  revisionSha1?: string | null;
  sourceUrl?: string | null;
  attribution?: Record<string, unknown> | null;
}

export interface ContextDocument {
  title: string;
  ns: number;
  rawWikitext: string;
  cleanText: string;
  categories: string[];
  contextKind: ContextKind;
  contextTags: string[];
  metadata?: ContextSourceMetadata;
}

export interface WikiPageInput {
  title: string;
  ns: number;
  text: string;
  categories?: string[];
  metadata?: ContextSourceMetadata;
}

export interface WikiBuildOptions {
  allowedNamespaces?: number[];
}

export interface ContextChunk {
  sourceKey: string;
  title: string;
  summary: string;
  contentHash: string;
  wikiCategories: string[];
  contextKind: ContextKind;
  contextTags: string[];
  chunkIndex: number;
  totalChunks: number;
  wikiPageId: number | null;
  wikiRevisionId: number | null;
  wikiRevisionTimestamp: string | null;
  wikiRevisionSha1: string | null;
  sourceUrl: string | null;
  attribution: Record<string, unknown> | null;
}

export type WikiChunk = ContextChunk;

interface WikiPageForScore {
  title: string;
  text: string;
}

const SIMS4_WORLDS = new Set([
  'willow creek',
  'oasis springs',
  'newcrest',
  'magnolia promenade',
  'windenburg',
  'san myshuno',
  'forgotten hollow',
  'brindleton bay',
  'del sol valley',
  'strangerville',
  'sulani',
  'glimmerbrook',
  'britechester',
  'evergreen harbor',
  'mt. komorebi',
  'henford-on-bagley',
  'tartosa',
  'moonwood mill',
  'copperdale',
  'san sequoia',
  'chestnut ridge',
  'tomarang',
  'ciudad enamorada',
  'ravenwood',
  'nordhaven',
  'innisgreen',
  'gibbi point',
  'ondarion',
  'granite falls',
  'selvadorada',
  'batuu',
]);

const SIMS4_PACK_KEYWORDS = [
  'get to work',
  'get together',
  'city living',
  'cats & dogs',
  'seasons',
  'get famous',
  'island living',
  'discover university',
  'eco lifestyle',
  'snowy escape',
  'cottage living',
  'high school years',
  'growing together',
  'horse ranch',
  'for rent',
  'lovestruck',
  'life & death',
  'adventure awaits',
  'strangerville',
  'realm of magic',
  'journey to batuu',
  'parenthood',
  'vampires',
  'jungle adventure',
  'spa day',
  'dine out',
  'outdoor retreat',
  'werewolves',
];

const SIMS4_TEMPLATE_REGEX = /\{\{(?:Sims\s*4|TS4|The\s+Sims\s+4)[^}]*\}\}/i;
const SIMS4_CATEGORY_REGEX = /\[\[Category:[^\]]*(?:Sims\s*4|TS4|The\s+Sims\s+4)[^\]]*\]\]/gi;
const SIMS123_ONLY_REGEX = /\{\{(?:Sims\s*[123]|TS[123]|The\s+Sims\s+[123])\}\}/i;
const MAX_CHUNK_CHARS = 2000;
const GAMEPLAY_PRIORITY_TITLE_REGEX =
  /^(?:emotion|emotions|mood|moods|moodlet|moodlets|simology|need|needs|want|wants|fear|fears|create a sim|happy|sad|angry|bored|focused|flirty|inspired|playful|tense|uncomfortable|embarrassed|dazed|confident|fine)$|\/Patch\s+\d+\b|\bpatch(?:es)?\b|\bupdate(?:s)?\b/i;
const GAMEPLAY_PRIORITY_CATEGORY_REGEX =
  /^(?:emotion|emotions|mood|moods|moodlet|moodlets|simology|need|needs|want|wants|fear|fears|game mechanics|patches and updates(?: for .*)?)$/i;
const WORLD_PRIORITY_CATEGORY_REGEX = /^(?:locations?|streets?|transportation|neighborhoods?|worlds?|secret lots)$/i;
const OBJECT_PRIORITY_CATEGORY_REGEX = /^(?:objects?.*|.* objects|furniture|collectibles?|build mode|buy mode|food|plants|storage objects|bedroom objects|living room objects)$/i;
const CHARACTER_PRIORITY_CATEGORY_REGEX = /^(?!(?:The Sims|Objects? )\b).*(?:\bSims\b|characters?|families|households|townies|downtownies|NPCs).*$/i;
const REFERENCE_PRIORITY_TITLE_REGEX = /(?:\bdisambiguation\b|\(disambiguation\)$|^list of\b)/i;
const REFERENCE_PRIORITY_CATEGORY_REGEX = /^(?:lists?|disambiguation pages?)$/i;
const LOW_VALUE_SECTION_TITLES = new Set([
  'references',
  'reference',
  'external links',
  'gallery',
  'notes',
  'sources',
  'see also',
]);

const DEFAULT_ALLOWED_WIKI_NAMESPACES = [0];
const FANON_NAMESPACE_ID = 112;
const INFOBOX_FACT_KEYS = new Map<string, string>([
  ['game', 'Game'],
  ['games', 'Game'],
  ['gender', 'Gender'],
  ['sex', 'Gender'],
  ['age', 'Age'],
  ['life state', 'Life state'],
  ['life_state', 'Life state'],
  ['state', 'Life state'],
  ['career', 'Career'],
  ['education', 'Education'],
  ['family', 'Family'],
  ['parents', 'Parents'],
  ['parent', 'Parents'],
  ['siblings', 'Siblings'],
  ['sibling', 'Siblings'],
  ['spouse', 'Spouse'],
  ['wife', 'Spouse'],
  ['husband', 'Spouse'],
  ['romances', 'Romances'],
  ['romance', 'Romances'],
  ['children', 'Children'],
  ['child', 'Children'],
  ['aspiration', 'Aspiration'],
  ['ltw', 'Lifetime want'],
  ['trait', 'Traits'],
  ['traits', 'Traits'],
  ['trait1', 'Traits'],
  ['trait2', 'Traits'],
  ['trait3', 'Traits'],
  ['trait4', 'Traits'],
  ['neighborhood', 'Neighborhood'],
  ['world', 'World'],
  ['playability', 'Playability'],
  ['caption', 'Caption'],
]);

const KIND_RULES: Array<{ kind: ContextKind; tags: string[]; patterns: RegExp[] }> = [
  {
    kind: 'character',
    tags: ['character', 'sim', 'household'],
    patterns: [
      /\bpre-made sim\b/i,
      /\bis a pre-made\b/i,
      /\bis a (?:pre-made |playable |deceased |non-playable )?(?:sim|pet|nanny|villager|character)\b/i,
      /\bdowntownie\b/i,
      /\bnpc\b/i,
      /\btownie\b/i,
      /\bhousehold\b/i,
      /\bfamily\b/i,
      /\bsims? in the sims 4\b/i,
      /\[\[Category:[^\]]*(?:Sims in|Pre-made Sims|Families|Households|NPCs|Townies|Villager characters|Characters|Sims wearing|Sims with)[^\]]*\]\]/i,
      /\{\{(?:Sim|Infobox sim|Simbio)[^}]*\}\}/i,
    ],
  },
  {
    kind: 'world',
    tags: ['world', 'neighborhood', 'place'],
    patterns: [
      /\bis a (?:destination |residential |hidden |special )?world\b/i,
      /\bis a neighborhood\b/i,
      /\bworlds? in the sims 4\b/i,
      /\bneighborhoods? in the sims 4\b/i,
      /\[\[Category:[^\]]*(?:Worlds|Neighborhoods|Secret lots|Locations|Streets|Transportation)[^\]]*\]\]/i,
    ],
  },
  {
    kind: 'pack',
    tags: ['pack', 'dlc'],
    patterns: [
      /\bexpansion pack\b/i,
      /\bgame pack\b/i,
      /\bstuff pack\b/i,
      /\bkit\b/i,
      /\bdownloadable content\b/i,
      /\[\[Category:[^\]]*(?:Expansion packs|Game packs|Stuff packs|Kits)[^\]]*\]\]/i,
    ],
  },
  {
    kind: 'gameplay',
    tags: ['gameplay', 'mechanic'],
    patterns: [
      /\bskill\b/i,
      /\bcareer\b/i,
      /\btrait\b/i,
      /\baspiration\b/i,
      /\bmoodlet\b/i,
      /\binteraction\b/i,
      /\bgameplay\b/i,
      /\bgame mechanics?\b/i,
      /\bsimology\b/i,
      /\bpatch(?:es)? and updates?\b/i,
      /\bpet(?:s)?\b/i,
      /\bwild animals?\b/i,
      /\boccult\b/i,
      /\bholiday\b/i,
      /\[\[Category:[^\]]*(?:Skills|Careers|Traits|Aspirations|Gameplay|Game mechanics|Simology|Emotions|Patches and updates|Occults|Interactions|Pets|Wild animals)[^\]]*\]\]/i,
    ],
  },
  {
    kind: 'object',
    tags: ['object', 'item'],
    patterns: [
      /\bobject\b/i,
      /\bfurniture\b/i,
      /\bcollectible\b/i,
      /\bbuild mode\b/i,
      /\bbuy mode\b/i,
      /\bfood\b/i,
      /\[\[Category:[^\]]*(?:Objects|Furniture|Collectibles|Build mode|Buy mode|Food)[^\]]*\]\]/i,
    ],
  },
  {
    kind: 'lore',
    tags: ['lore', 'story'],
    patterns: [
      /\blore\b/i,
      /\bhistory\b/i,
      /\btimeline\b/i,
      /\bstory\b/i,
      /\buniverse\b/i,
      /\bsimnation\b/i,
      /\bcorporation\b/i,
      /\buniversity\b/i,
      /\[\[Category:[^\]]*(?:Lore|History|Families|Organizations|Universities)[^\]]*\]\]/i,
    ],
  },
];

export function computeContentHash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function normalizeWikiTitleForKey(title: string): string {
  return title.trim().replace(/_/g, ' ').replace(/\s+/g, ' ') || 'Unknown';
}

export function buildWikiSourceUrl(title: string): string {
  const normalized = normalizeWikiTitleForKey(title).replace(/ /g, '_');
  const encoded = normalized
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
  return `${SIMS_FANDOM_PAGE_BASE_URL}${encoded}`;
}

export function buildWikiAttribution(input: {
  title: string;
  sourceUrl: string | null;
  pageId: number | null;
  revisionId: number | null;
  revisionTimestamp: string | null;
  revisionSha1: string | null;
}): Record<string, unknown> {
  return {
    source: 'The Sims Wiki',
    host: 'sims.fandom.com',
    title: input.title,
    sourceUrl: input.sourceUrl,
    pageId: input.pageId,
    revisionId: input.revisionId,
    revisionTimestamp: input.revisionTimestamp,
    revisionSha1: input.revisionSha1,
    licenseNote: 'Fandom wiki content requires attribution; verify the wiki page license before redistribution.',
  };
}

export function extractCategories(wikitext: string): string[] {
  const categoryRegex = /\[\[Category:([^\]|]+)(?:\|[^\]]+)?\]\]/gi;
  const categories: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = categoryRegex.exec(wikitext)) !== null) {
    const category = match[1].trim();
    if (category) categories.push(category);
  }
  return [...new Set(categories)];
}

function stripLowValueSections(raw: string): string {
  const lines = raw.split(/\r?\n/);
  const output: string[] = [];
  let skipping = false;

  for (const line of lines) {
    const heading = line.match(/^\s*={2,6}\s*(.+?)\s*={2,6}\s*$/);
    if (heading) {
      const normalizedHeading = heading[1].trim().toLowerCase();
      skipping = LOW_VALUE_SECTION_TITLES.has(normalizedHeading);
      if (skipping) continue;
    }
    if (!skipping) output.push(line);
  }

  return output.join('\n');
}

export function cleanWikitext(raw: string): string {
  let text = raw;

  if (/^#REDIRECT/i.test(text.trim())) return '';

  const infoboxFacts = extractInfoboxFacts(text);

  text = text.replace(/<!--[\s\S]*?-->/g, '');
  text = stripLowValueSections(text);

  for (let i = 0; i < 4; i++) {
    text = text.replace(/\{\{[^{}]*\}\}/g, '');
  }

  text = text.replace(/\{\{[^}]*\}\}/g, '');
  text = text.replace(/\[\[(?:File|Image):[^\]]*\]\]/gi, '');
  text = text.replace(/\{\|[\s\S]*?\|\}/g, '');
  text = text.replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '');
  text = text.replace(/<ref[^>]*\/>/gi, '');
  text = text.replace(/<\/?[^>]+>/g, '');
  text = text.replace(/\[\[Category:[^\]]*\]\]/gi, '');
  text = text.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2');
  text = text.replace(/\[\[([^\]]+)\]\]/g, '$1');
  text = text.replace(/\[https?:\/\/[^\s\]]+\s+([^\]]+)\]/g, '$1');
  text = text.replace(/\[https?:\/\/[^\]]+\]/g, '');
  text = text.replace(/'{2,5}/g, '');
  text = text.replace(/^={2,6}\s*(.+?)\s*={2,6}$/gm, '\n\n$1\n\n');
  text = text.replace(/^__[^_\n]+__$/gm, '');
  text = text.replace(/^\s*(?:ar|bg|ca|cs|da|de|el|es|fi|fr|he|hu|it|ja|ko|nl|no|pl|pt|pt-br|ro|ru|sv|th|tr|uk|vi|zh|zh-hans|zh-hant):[^\n]+$/gim, '');
  text = text.replace(/^\s*(?:File|Image):[^\n]+$/gim, '');
  text = text.replace(/^\s*[\w .,'()!+\-]+?\.(?:png|jpe?g|gif|webp|svg)\s*$/gim, '');
  text = text.replace(/^\s*(?:\|-|\|}|\{\||!.*|\|.*)\s*$/gm, '');
  text = text.replace(/[ \t]+/g, ' ');
  text = text.replace(/\n{3,}/g, '\n\n');

  const cleaned = text.trim();
  return [infoboxFacts, cleaned].filter(Boolean).join('\n\n').trim();
}

export function chunkText(text: string): string[] {
  if (text.length <= MAX_CHUNK_CHARS) return [text];

  const paragraphs = text.split(/\n\n+/);
  const chunks: string[] = [];
  let current = '';

  for (const para of paragraphs) {
    if (current.length + para.length + 2 > MAX_CHUNK_CHARS && current.length > 0) {
      chunks.push(current.trim());
      current = para;
    } else {
      current += `${current ? '\n\n' : ''}${para}`;
    }
  }

  if (current.trim()) {
    chunks.push(current.trim());
  }

  return chunks.length > 0 ? chunks : [text.slice(0, MAX_CHUNK_CHARS)];
}

export function scoreSims4Relevance(page: WikiPageForScore): number {
  let score = 0;
  const titleLower = page.title.toLowerCase();
  const textLower = page.text.toLowerCase();

  if (titleLower.includes('sims 4') || titleLower.includes('ts4')) score += 3;
  if (SIMS4_WORLDS.has(titleLower)) score += 4;
  for (const pack of SIMS4_PACK_KEYWORDS) {
    if (titleLower.includes(pack)) {
      score += 2;
      break;
    }
  }

  if (SIMS4_TEMPLATE_REGEX.test(page.text)) score += 3;

  const catMatches = page.text.match(SIMS4_CATEGORY_REGEX);
  if (catMatches && catMatches.length > 0) score += 3;

  if (textLower.includes('the sims 4')) score += 1;
  if (textLower.includes('simoleon') || textLower.includes('plumbob')) score += 1;
  if (textLower.includes('woohoo')) score += 1;

  let packMentions = 0;
  for (const pack of SIMS4_PACK_KEYWORDS) {
    if (textLower.includes(pack)) packMentions++;
  }
  if (packMentions >= 2) score += 2;

  if (score <= 1 && SIMS123_ONLY_REGEX.test(page.text)) score -= 5;

  return score;
}

function normalizeTag(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/&amp;/g, '&')
    .replace(/[^a-z0-9&+.-]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function classifyWikiContext(input: {
  title: string;
  rawWikitext: string;
  cleanText: string;
  categories: string[];
}): { contextKind: ContextKind; contextTags: string[] } {
  const title = normalizeWikiTitleForKey(input.title);
  const haystack = [
    title,
    input.rawWikitext,
    input.cleanText.slice(0, 2000),
    ...input.categories.map((category) => `[[Category:${category}]]`),
  ].join('\n');
  const titleLower = title.toLowerCase();
  const tags = new Set<string>();

  for (const pack of SIMS4_PACK_KEYWORDS) {
    if (haystack.toLowerCase().includes(pack)) {
      tags.add(normalizeTag(pack));
    }
  }

  if (SIMS4_WORLDS.has(titleLower)) {
    tags.add('world');
    tags.add(normalizeTag(title));
    return {
      contextKind: 'world',
      contextTags: [...tags],
    };
  }

  if (
    REFERENCE_PRIORITY_TITLE_REGEX.test(title) ||
    input.categories.some((category) => REFERENCE_PRIORITY_CATEGORY_REGEX.test(category))
  ) {
    tags.add('reference');
    if (/^list of\b/i.test(title)) tags.add('list');
    if (/disambiguation/i.test(title) || /may refer to:/i.test(input.cleanText.slice(0, 500))) {
      tags.add('disambiguation');
    }
    for (const category of input.categories.slice(0, 12)) {
      const normalized = normalizeTag(category);
      if (normalized) tags.add(normalized);
    }
    return {
      contextKind: 'unknown',
      contextTags: [...tags].slice(0, 32),
    };
  }

  if (input.categories.some((category) => WORLD_PRIORITY_CATEGORY_REGEX.test(category))) {
    tags.add('world');
    tags.add('location');
    for (const category of input.categories.slice(0, 12)) {
      const normalized = normalizeTag(category);
      if (normalized) tags.add(normalized);
    }
    return {
      contextKind: 'world',
      contextTags: [...tags].slice(0, 32),
    };
  }

  if (input.categories.some((category) => OBJECT_PRIORITY_CATEGORY_REGEX.test(category))) {
    tags.add('object');
    tags.add('item');
    for (const category of input.categories.slice(0, 12)) {
      const normalized = normalizeTag(category);
      if (normalized) tags.add(normalized);
    }
    return {
      contextKind: 'object',
      contextTags: [...tags].slice(0, 32),
    };
  }

  if (
    GAMEPLAY_PRIORITY_TITLE_REGEX.test(title) ||
    input.categories.some((category) => GAMEPLAY_PRIORITY_CATEGORY_REGEX.test(category))
  ) {
    tags.add('gameplay');
    tags.add('mechanic');
    if (/patch|update/i.test(title) || input.categories.some((category) => /patches and updates/i.test(category))) {
      tags.add('update');
      tags.add('patch');
    }
    for (const category of input.categories.slice(0, 12)) {
      const normalized = normalizeTag(category);
      if (normalized) tags.add(normalized);
    }
    return {
      contextKind: 'gameplay',
      contextTags: [...tags].slice(0, 32),
    };
  }

  if (input.categories.some((category) => CHARACTER_PRIORITY_CATEGORY_REGEX.test(category))) {
    tags.add('character');
    tags.add('sim');
    for (const category of input.categories.slice(0, 12)) {
      const normalized = normalizeTag(category);
      if (normalized) tags.add(normalized);
    }
    return {
      contextKind: 'character',
      contextTags: [...tags].slice(0, 32),
    };
  }

  for (const rule of KIND_RULES) {
    if (rule.patterns.some((pattern) => pattern.test(haystack))) {
      for (const tag of rule.tags) tags.add(tag);
      for (const category of input.categories.slice(0, 12)) {
        const normalized = normalizeTag(category);
        if (normalized) tags.add(normalized);
      }
      return {
        contextKind: rule.kind,
        contextTags: [...tags].slice(0, 32),
      };
    }
  }

  for (const category of input.categories.slice(0, 12)) {
    const normalized = normalizeTag(category);
    if (normalized) tags.add(normalized);
  }

  return {
    contextKind: 'unknown',
    contextTags: [...tags].slice(0, 32),
  };
}

function normalizeAllowedNamespaces(options: WikiBuildOptions | undefined): Set<number> {
  const namespaces = options?.allowedNamespaces?.length
    ? options.allowedNamespaces
    : DEFAULT_ALLOWED_WIKI_NAMESPACES;
  return new Set(
    namespaces
      .filter((value) => Number.isInteger(value))
      .map((value) => Number(value))
  );
}

function decodeTemplateValue(value: string): string {
  return value
    .replace(/\[\[(?:File|Image):[^\]]*\]\]/gi, '')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\{\{([^{}]+)\}\}/g, (_, inner: string) => {
      const parts = String(inner)
        .split('|')
        .map((part) => part.trim())
        .filter(Boolean);
      return parts.length > 1 ? parts.slice(1).join(', ') : '';
    })
    .replace(/<br\s*\/?>/gi, ', ')
    .replace(/<\/?[^>]+>/g, '')
    .replace(/'{2,5}/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractInfoboxFacts(raw: string): string {
  const facts = new Map<string, string[]>();
  const lines = raw.split(/\r?\n/);
  let inInfobox = false;
  let templateDepth = 0;

  for (const line of lines) {
    if (!inInfobox && /\{\{\s*(?:Infobox|Sim|Simbio|Template:Sim)/i.test(line)) {
      inInfobox = true;
    }
    if (!inInfobox) continue;

    templateDepth += (line.match(/\{\{/g) ?? []).length;
    templateDepth -= (line.match(/\}\}/g) ?? []).length;

    const match = line.match(/^\s*\|\s*([^=]+?)\s*=\s*(.+?)\s*$/);
    if (match) {
      const rawKey = match[1].trim().toLowerCase();
      const label = INFOBOX_FACT_KEYS.get(rawKey);
      const value = decodeTemplateValue(match[2]);
      if (label && value) {
        const existing = facts.get(label) ?? [];
        existing.push(value);
        facts.set(label, existing);
      }
    }

    if (templateDepth <= 0 && /\}\}/.test(line)) break;
  }

  if (facts.size === 0) return '';
  const rendered = [...facts.entries()]
    .map(([label, values]) => `${label}: ${[...new Set(values)].join(', ')}`)
    .join('; ');
  return rendered ? `Infobox facts: ${rendered}.` : '';
}

function buildNamespaceTags(page: WikiPageInput): string[] {
  if (page.ns === 0) return [];
  const tags = [`namespace_${page.ns}`];
  if (page.ns === FANON_NAMESPACE_ID || /^fanon:/i.test(page.title)) {
    tags.push('fanon');
  }
  return tags;
}

export function buildContextDocument(page: WikiPageInput, options: WikiBuildOptions = {}): ContextDocument | null {
  if (!normalizeAllowedNamespaces(options).has(page.ns)) return null;

  const cleanText = cleanWikitext(page.text);
  if (cleanText.length < 50) return null;

  const categories = page.categories?.length ? page.categories : extractCategories(page.text);
  const classified = classifyWikiContext({
    title: page.title,
    rawWikitext: page.text,
    cleanText,
    categories,
  });

  return {
    title: normalizeWikiTitleForKey(page.title),
    ns: page.ns,
    rawWikitext: page.text,
    cleanText,
    categories,
    contextKind: classified.contextKind,
    contextTags: [...new Set([...classified.contextTags, ...buildNamespaceTags(page)])].slice(0, 32),
    metadata: page.metadata,
  };
}

export function computeWikiChunkContentHash(input: {
  title: string;
  summary: string;
  wikiCategories: string[];
  contextKind?: ContextKind | null;
  contextTags?: string[] | null;
  chunkIndex: number;
  totalChunks: number;
}): string {
  return computeContentHash(
    JSON.stringify({
      title: input.title,
      summary: input.summary,
      wikiCategories: input.wikiCategories,
      contextKind: input.contextKind ?? 'unknown',
      contextTags: input.contextTags ?? [],
      chunkIndex: input.chunkIndex,
      totalChunks: input.totalChunks,
    })
  );
}

export function buildWikiChunksFromPage(page: WikiPageInput, options: WikiBuildOptions = {}): WikiChunk[] {
  const document = buildContextDocument(page, options);
  if (!document) return [];

  const textChunks = chunkText(document.cleanText);
  const pageId = document.metadata?.pageId ?? null;
  const revisionId = document.metadata?.revisionId ?? null;
  const revisionTimestamp = document.metadata?.revisionTimestamp ?? null;
  const revisionSha1 = document.metadata?.revisionSha1 ?? null;
  const sourceUrl = document.metadata?.sourceUrl ?? buildWikiSourceUrl(document.title);
  const attribution =
    document.metadata?.attribution ??
    buildWikiAttribution({
      title: document.title,
      sourceUrl,
      pageId,
      revisionId,
      revisionTimestamp,
      revisionSha1,
    });

  return textChunks.map((summary, chunkIndex) => {
    const base = {
      title: document.title,
      summary,
      wikiCategories: document.categories,
      contextKind: document.contextKind,
      contextTags: document.contextTags,
      chunkIndex,
      totalChunks: textChunks.length,
    };

    return {
      sourceKey: `wiki:${normalizeWikiTitleForKey(document.title)}`,
      ...base,
      contentHash: computeWikiChunkContentHash(base),
      wikiPageId: pageId,
      wikiRevisionId: revisionId,
      wikiRevisionTimestamp: revisionTimestamp,
      wikiRevisionSha1: revisionSha1,
      sourceUrl,
      attribution,
    };
  });
}

export function buildGameKnowledgeEmbeddingText(input: {
  title: string;
  summary: string;
  sourceType: string;
  tuningType?: string | null;
  contextKind?: ContextKind | string | null;
  contextTags?: string[] | null;
  wikiCategories?: string[] | null;
}): string {
  if (input.sourceType !== 'wiki') {
    return [input.title, input.tuningType ? `Tuning type: ${input.tuningType}` : '', input.summary]
      .filter(Boolean)
      .join('\n');
  }

  const labels = [
    input.contextKind && input.contextKind !== 'unknown' ? `Context kind: ${input.contextKind}` : '',
    input.contextTags?.length ? `Context tags: ${input.contextTags.slice(0, 12).join(', ')}` : '',
    input.wikiCategories?.length ? `Wiki categories: ${input.wikiCategories.slice(0, 8).join(', ')}` : '',
  ].filter(Boolean);

  return [input.title, ...labels, input.summary].join('\n');
}
