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
