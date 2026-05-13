import { XMLParser } from 'fast-xml-parser';

const INSTANCE_ID_REGEX = /\b0x[0-9a-fA-F]{6,16}\b/g;
const TITLE_CASE_PHRASE_REGEX = /\b[A-Z][\p{L}'’\-]+(?:\s+[A-Z][\p{L}'’\-]+){0,4}\b/gu;

const CATEGORY_KEYWORDS: Record<string, string[]> = {
  career: ['career', 'job', 'work', 'promotion', 'shift'],
  emotion: ['emotion', 'mood', 'moodlet', 'sad', 'angry', 'happy', 'tense', 'inspired'],
  interaction: ['interaction', 'romance', 'flirt', 'chat', 'talk', 'woohoo', 'kiss', 'social'],
  relationship: ['relationship', 'friendship', 'romance', 'partner', 'spouse'],
  aspiration: ['aspiration', 'goal', 'milestone'],
  trait: ['trait', 'personality'],
  skill: ['skill', 'level up', 'level', 'mastery'],
  object: ['object', 'furniture', 'build', 'buy', 'inventory'],
};

/** Maps common Sims 4 Instance ID prefixes to semantic categories */
const INSTANCE_PREFIX_CATEGORIES: Record<string, string> = {
  'buff_': 'emotion/buff',
  'trait_': 'trait',
  'career_': 'career',
  'interaction_': 'interaction',
  'aspiration_': 'aspiration',
  'recipe_': 'cooking/recipe',
  'object_': 'object/furniture',
  'lot_': 'lot/venue',
  'club_': 'club/group',
  'death_': 'death/ghost',
  'holiday_': 'holiday/event',
  'spell_': 'magic/spell',
  'vampire_': 'vampire',
  'pet_': 'pet/animal',
  'weather_': 'weather/season',
  'situation_': 'situation/event',
  'whim_': 'whim/desire',
  'loot_': 'loot/reward',
  'notification_': 'notification/ui',
  'tutorial_': 'tutorial/guide',
  'reward_': 'reward/achievement',
  'storyline_': 'storyline/narrative',
  'festival_': 'festival/event',
  'drama_': 'drama/event',
};

/** Expands a category tag into a human-readable description for AI context */
export function expandCategoryContext(tag: string): string {
  const map: Record<string, string> = {
    'emotion/buff': 'Sim emotional states, moodlets, buffs — use emotionally appropriate Vietnamese',
    'trait': 'personality traits that define Sim behavior — translate as character descriptions',
    'career': 'job descriptions, promotions, work events — use professional Vietnamese tone',
    'interaction': 'social actions between Sims — use conversational Vietnamese',
    'aspiration': 'life goals and milestones — use aspirational, motivational tone',
    'cooking/recipe': 'food recipes and cooking actions — translate food names naturally',
    'object/furniture': 'game objects and furniture — translate as product descriptions',
    'lot/venue': 'lot types and venue descriptions — translate as location names',
    'club/group': 'club activities and group dynamics — use social context',
    'death/ghost': 'death types and ghost interactions — use dramatic Vietnamese',
    'holiday/event': 'holiday celebrations and seasonal events — use festive language',
    'magic/spell': 'magical spells and supernatural actions — use mystical vocabulary',
    'vampire': 'vampire lore and abilities — use dark, dramatic vocabulary',
    'pet/animal': 'pet interactions and animal behavior — use affectionate language',
    'weather/season': 'weather conditions and seasonal changes — use descriptive language',
    'situation/event': 'in-game situations and triggered events',
    'whim/desire': 'Sim wishes and desires — use personal, emotional tone',
    'loot/reward': 'rewards and loot from activities',
    'notification/ui': 'UI notifications and system messages — keep concise',
    'tutorial/guide': 'tutorial instructions and guidance — use clear, directive language',
    'reward/achievement': 'achievement descriptions and reward unlocks',
    'storyline/narrative': 'story progression and narrative events — use storytelling tone',
    'festival/event': 'festival activities and community events',
    'drama/event': 'dramatic events and story twists',
    'relationship': 'relationship statuses and romantic interactions',
    'skill': 'skill progression and mastery descriptions',
    'object': 'game objects and items',
    'emotion': 'emotional states and moods',
  };
  return map[tag] ?? tag;
}

export interface XmlContextExtractionResult {
  fileName: string;
  parserValidated: boolean;
  instanceIds: string[];
  sourcePaths: string[];
  semanticHints: string[];
  suggestedKeywordRules: string[];
  heuristicCategoryTags: string[];
  crossPackCandidate: boolean;
  ambiguousHintCount: number;
}

function normalizeInstanceId(value: string): string {
  const trimmed = value.trim();
  return trimmed.startsWith('0x') || trimmed.startsWith('0X')
    ? `0x${trimmed.slice(2).toUpperCase()}`
    : `0x${trimmed.toUpperCase()}`;
}

function sanitizeHint(value: string): string | null {
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (!normalized) return null;
  if (normalized.length < 3 || normalized.length > 80) return null;
  if (!/[A-Za-z]/.test(normalized)) return null;
  if (INSTANCE_ID_REGEX.test(normalized)) return null;
  return normalized;
}

function extractPhrases(input: string): string[] {
  return [...new Set((input.match(TITLE_CASE_PHRASE_REGEX) ?? []).map((phrase) => phrase.trim()))];
}

function walkNode(
  node: unknown,
  path: string,
  collector: {
    instanceIds: Set<string>;
    sourcePaths: Set<string>;
    semanticHints: Set<string>;
    suggestedKeywordRules: Set<string>;
    categoryTags: Set<string>;
  }
) {
  if (typeof node === 'string') {
    const ids = node.match(INSTANCE_ID_REGEX) ?? [];
    for (const id of ids) {
      collector.instanceIds.add(normalizeInstanceId(id));
      collector.sourcePaths.add(path);
    }

    const hint = sanitizeHint(node);
    if (hint) {
      collector.semanticHints.add(hint);
      for (const phrase of extractPhrases(hint)) {
        collector.suggestedKeywordRules.add(phrase);
      }

      const lowercase = hint.toLowerCase();
      for (const [categoryTag, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
        if (keywords.some((keyword) => lowercase.includes(keyword))) {
          collector.categoryTags.add(categoryTag);
        }
      }
    }
    return;
  }

  if (Array.isArray(node)) {
    node.forEach((entry, index) => walkNode(entry, `${path}[${index}]`, collector));
    return;
  }

  if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      walkNode(value, path ? `${path}.${key}` : key, collector);
    }
  }
}

export function extractXmlContext(fileName: string, xmlContent: string): XmlContextExtractionResult {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '',
    trimValues: true,
  });

  let parsed: unknown = null;
  let parserValidated = false;
  try {
    parsed = parser.parse(xmlContent);
    parserValidated = true;
  } catch {
    parserValidated = false;
  }

  const collector = {
    instanceIds: new Set<string>(),
    sourcePaths: new Set<string>(),
    semanticHints: new Set<string>(),
    suggestedKeywordRules: new Set<string>(),
    categoryTags: new Set<string>(),
  };

  if (parsed) {
    walkNode(parsed, '', collector);
  }

  for (const match of xmlContent.match(INSTANCE_ID_REGEX) ?? []) {
    collector.instanceIds.add(normalizeInstanceId(match));
  }

  const fileLower = fileName.toLowerCase();
  for (const [categoryTag, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
    if (keywords.some((keyword) => fileLower.includes(keyword))) {
      collector.categoryTags.add(categoryTag);
    }
  }

  // Extract categories from Instance ID prefixes in filename
  for (const [prefix, category] of Object.entries(INSTANCE_PREFIX_CATEGORIES)) {
    if (fileLower.includes(prefix)) {
      collector.categoryTags.add(category);
    }
  }

  const semanticHints = [...collector.semanticHints].slice(0, 15);
  const suggestedKeywordRules = [...collector.suggestedKeywordRules].slice(0, 12);
  const sourcePaths = [...collector.sourcePaths].slice(0, 20);

  return {
    fileName,
    parserValidated,
    instanceIds: [...collector.instanceIds],
    sourcePaths,
    semanticHints,
    suggestedKeywordRules,
    heuristicCategoryTags: [...collector.categoryTags],
    crossPackCandidate: fileLower.includes('basegame') && suggestedKeywordRules.length > 0,
    ambiguousHintCount: Math.max(0, suggestedKeywordRules.length - Math.min(5, suggestedKeywordRules.length)),
  };
}
