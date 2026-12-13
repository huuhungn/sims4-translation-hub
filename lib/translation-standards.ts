import rawStandards from '../data/translation-standards.json';
import { findTargetTermRanges, isValidExcludePhrases, sourceHasTerm, targetHasTerm, type GlossaryMatchRule } from './glossary-matching';
import { PACK_TAG_BY_NAME } from './sims-reference';

/**
 * Loads data/translation-standards.json, the single source of the translation standards, and derives the lint rules
 * from it. Adding a term or a kept-English name to the file adds the check; nothing here names a term.
 */

export type StandardTerm = GlossaryMatchRule & {
  en: string;
  /** Equal to en for a name that stays in English. */
  vi: string;
  /** Spellings the standard replaced; flagged when the source has the term. */
  forbidden: string[];
  /** keepEnglish group ("world_name", "sim_name", "pack_name"...); null for entries of terms. */
  category: string | null;
};

export type TranslationStandards = { terms: StandardTerm[] };

export type StandardsLintCode = 'english_term_left' | 'forbidden_term' | 'proper_name_translated';

export type StandardsFinding = { code: StandardsLintCode; message: string; terms: string[] };

const TERM_FIELDS = new Set(['en', 'vi', 'acceptVariants', 'sourceVariants', 'forbidden', 'caseSensitive', 'excludePattern', 'note']);

const isStringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string' && item.trim().length > 0);

const keptName = (name: string, category: string): StandardTerm => ({
  en: name,
  vi: name,
  forbidden: [],
  acceptVariants: [],
  sourceVariants: [],
  // Names keep their exact spelling, so "Willow Creek" in a sentence is not confused with the words "willow creek".
  caseSensitive: true,
  category,
});

/**
 * Pack titles from lib/sims-reference.ts ("EP12 - High School Years"). Only the full title counts in the source
 * ("The Sims 4 High School Years"), because short titles such as "Seasons" or "Spa Day" are also everyday words.
 */
export function packNameTerms(labels: readonly string[]): StandardTerm[] {
  return labels
    .map((label) => label.replace(/^[A-Z_]+\d* - /, '').trim())
    .filter((name) => name && name !== 'Base Game')
    .map((name) => ({
      ...keptName(`The Sims 4 ${name}`, 'pack_name'),
      sourceVariants: [`The Sims™ 4 ${name}`],
      // Translations may move the pack kind out of the name ("Bộ Kit The Sims™ 4 Pastel Pop"); a one-word rest such
      // as "Toddler" is an everyday word, not the pack.
      acceptVariants: [...new Set([name, name.replace(/ (?:Kit|Stuff Pack|Stuff|Game Pack|Pack)$/, '')])].filter((variant) => variant.includes(' ')),
    }));
}

/** Validates the raw file and expands keepEnglish groups and pack names into terms; throws one error listing every problem. */
export function compileTranslationStandards(raw: unknown, packLabels: readonly string[] = []): TranslationStandards {
  const problems: string[] = [];
  const data = (raw ?? {}) as { version?: unknown; terms?: unknown; keepEnglish?: unknown };
  if (data.version !== 1) problems.push(`version must be 1, got ${JSON.stringify(data.version)}`);
  if (!Array.isArray(data.terms)) problems.push('terms must be an array');
  if (typeof data.keepEnglish !== 'object' || data.keepEnglish === null || Array.isArray(data.keepEnglish)) {
    problems.push('keepEnglish must be an object of name lists');
  }

  const terms: StandardTerm[] = [];
  for (const [index, entry] of (Array.isArray(data.terms) ? data.terms : []).entries()) {
    const item = (entry ?? {}) as Record<string, unknown>;
    const where = `terms[${index}] (${String(item.en)})`;
    for (const key of Object.keys(item)) if (!TERM_FIELDS.has(key)) problems.push(`${where}: unknown field ${key}`);
    if (typeof item.en !== 'string' || !item.en.trim()) problems.push(`${where}: en must be a non-empty string`);
    if (typeof item.vi !== 'string' || !item.vi.trim()) problems.push(`${where}: vi must be a non-empty string`);
    for (const key of ['acceptVariants', 'sourceVariants', 'forbidden'] as const) {
      if (item[key] !== undefined && !isStringList(item[key])) problems.push(`${where}: ${key} must be a list of non-empty strings`);
    }
    if (item.caseSensitive !== undefined && typeof item.caseSensitive !== 'boolean') problems.push(`${where}: caseSensitive must be true or false`);
    if (item.excludePattern !== undefined && (typeof item.excludePattern !== 'string' || !isValidExcludePhrases(item.excludePattern))) {
      problems.push(`${where}: excludePattern must be short '|'-separated phrases`);
    }
    if (typeof item.en !== 'string' || typeof item.vi !== 'string') continue;
    terms.push({
      en: item.en.trim(),
      vi: item.vi.trim(),
      forbidden: isStringList(item.forbidden) ? item.forbidden : [],
      acceptVariants: isStringList(item.acceptVariants) ? item.acceptVariants : [],
      sourceVariants: isStringList(item.sourceVariants) ? item.sourceVariants : [],
      excludePattern: typeof item.excludePattern === 'string' ? item.excludePattern : null,
      caseSensitive: item.caseSensitive === true,
      category: null,
    });
  }

  for (const [category, names] of Object.entries((data.keepEnglish ?? {}) as Record<string, unknown>)) {
    if (isStringList(names)) terms.push(...names.map((name) => keptName(name.trim(), category)));
    else problems.push(`keepEnglish.${category} must be a list of non-empty strings`);
  }
  terms.push(...packNameTerms(packLabels));

  const seen = new Map<string, string>();
  for (const term of terms) {
    const key = term.en.toLocaleLowerCase('en-US');
    if (seen.has(key)) problems.push(`"${term.en}" is listed twice (${seen.get(key)} and ${term.category ?? 'terms'})`);
    seen.set(key, term.category ?? 'terms');
    // A forbidden spelling inside an accepted one ("lô" in "lô đất") would flag every correct translation.
    const accepted = [term.vi, ...(term.acceptVariants ?? [])];
    for (const spelling of term.forbidden) {
      if (accepted.some((value) => targetHasTerm(value, spelling))) problems.push(`"${term.en}": "${spelling}" is both accepted and forbidden`);
    }
  }

  if (problems.length > 0) throw new Error(`Invalid translation standards:\n- ${problems.join('\n- ')}`);
  return { terms };
}

export const TRANSLATION_STANDARDS = compileTranslationStandards(rawStandards, Object.keys(PACK_TAG_BY_NAME));

// Cheap substring prefilter: the whole-word matchers build a RegExp per call, and most of the ~500 terms never occur.
// Lowercased spellings are cached per list, since locale-aware lowercasing is the slow part.
const lowered = new WeakMap<readonly string[], string[]>();
const mentions = (lowerText: string, spellings: readonly string[]) => {
  let lower = lowered.get(spellings);
  if (!lower) lowered.set(spellings, (lower = spellings.map((spelling) => spelling.toLocaleLowerCase('vi-VN'))));
  return lower.some((spelling) => lowerText.includes(spelling));
};
// Spelling lists per term, built once so the cache above can key on them.
const spellingLists = new WeakMap<StandardTerm, { english: string[]; standard: string[]; targetVariants: string[] }>();
function spellingsOf(term: StandardTerm) {
  let lists = spellingLists.get(term);
  if (!lists) {
    const accepted = acceptedSpellings(term);
    const standard = [term.vi, ...accepted];
    // A case-sensitive spelling still counts in all caps ("WILLOW CREEK" in an upper-case heading).
    const upper = term.caseSensitive ? standard.map((spelling) => spelling.toLocaleUpperCase('vi-VN')) : [];
    const targetVariants = [...new Set([...accepted, ...upper])].filter((spelling) => spelling !== term.vi);
    lists = { english: [term.en, ...(term.sourceVariants ?? [])], standard, targetVariants };
    spellingLists.set(term, lists);
  }
  return lists;
}

const keptEnglish = (term: StandardTerm) => term.vi === term.en;
// A kept-English name may keep the source's plural ("Llamas").
const acceptedSpellings = (term: StandardTerm) => [...(term.acceptVariants ?? []), ...(keptEnglish(term) ? (term.sourceVariants ?? []) : [])];

// The standard spelling and accepted variants follow the term's caseSensitive, so "willow creek" is not "Willow Creek".
const hasStandardSpelling = (text: string, term: StandardTerm) =>
  targetHasTerm(text, term.vi, spellingsOf(term).targetVariants, term.caseSensitive === true);
const standardSpellingRanges = (text: string, term: StandardTerm) =>
  findTargetTermRanges(text, term.vi, spellingsOf(term).targetVariants, [], term.caseSensitive === true);

function blankRanges(text: string, ranges: readonly { start: number; end: number }[]): string {
  let result = text;
  for (const range of ranges) result = `${result.slice(0, range.start)}${' '.repeat(range.end - range.start)}${result.slice(range.end)}`;
  return result;
}

const shortList = (items: string[]) => `${items.slice(0, 4).join(', ')}${items.length > 4 ? ` and ${items.length - 4} more` : ''}`;

/**
 * Lint findings derived from the standards, one per code. Pass text with protected syntax already blanked out, so
 * token names such as {0.SimFirstName} never count as the word "Sim".
 */
export function findStandardsIssues(sourceText: string, targetText: string, standards: TranslationStandards = TRANSLATION_STANDARDS): StandardsFinding[] {
  // Decomposed accents ("lạc đà" typed as NFD) must match the stored NFC spellings.
  const source = sourceText.normalize('NFC');
  const target = targetText.normalize('NFC');
  const lowerSource = source.toLocaleLowerCase('vi-VN');
  const lowerTarget = target.toLocaleLowerCase('vi-VN');
  const translatedNames: StandardTerm[] = [];
  const englishLeft: StandardTerm[] = [];
  const forbidden: { term: StandardTerm; spelling: string }[] = [];
  let withoutKeptEnglish: string | null = null;
  let withoutSourceTerms: string | null = null;

  for (const term of standards.terms) {
    const spellings = spellingsOf(term);
    if (!mentions(lowerSource, spellings.english) || !sourceHasTerm(term.en, source, term)) continue;

    if (keptEnglish(term)) {
      if (!mentions(lowerTarget, spellings.standard) || !hasStandardSpelling(target, term)) translatedNames.push(term);
    } else if (mentions(lowerTarget, spellings.english)) {
      // English allowed by the standards is blanked first: the term's own spelling ("Reaper" inside "Grim Reaper") and
      // kept-English names ("The Sims 4 Toddler Stuff" for "Toddler").
      withoutKeptEnglish ??= blankKeptEnglish(source, lowerSource, target, lowerTarget, standards);
      const rest = blankRanges(withoutKeptEnglish, standardSpellingRanges(withoutKeptEnglish, term));
      if (sourceHasTerm(term.en, rest, term)) englishLeft.push(term);
    }

    // Replaced spellings stay case-insensitive: "Thần Chết" is as wrong as "thần chết". One inside the standard spelling
    // of another term the source has is that term's wording ("Thực Tập Sinh Thần Chết" for "Grimtern"), so it is blanked.
    if (term.forbidden.length > 0 && mentions(lowerTarget, term.forbidden)) {
      withoutSourceTerms ??= blankSourceTerms(source, lowerSource, target, lowerTarget, standards);
      for (const spelling of term.forbidden) if (targetHasTerm(withoutSourceTerms, spelling)) forbidden.push({ term, spelling });
    }
  }

  const findings: StandardsFinding[] = [];
  if (englishLeft.length > 0) {
    findings.push({
      code: 'english_term_left',
      message: englishLeftMessage(englishLeft),
      terms: englishLeft.map((term) => term.en),
    });
  }
  if (forbidden.length > 0) {
    findings.push({
      code: 'forbidden_term',
      message: `Replaced spelling: ${shortList(forbidden.map(({ term, spelling }) => `"${spelling}" for "${term.en}" (use "${term.vi}")`))}.`,
      terms: forbidden.map(({ term }) => term.en),
    });
  }
  if (translatedNames.length > 0) {
    findings.push({
      code: 'proper_name_translated',
      message: keptNamesMessage(translatedNames),
      terms: translatedNames.map((term) => term.en),
    });
  }
  return findings;
}

const englishLeftMessage = (terms: StandardTerm[]) => `Still in English: ${shortList(terms.map((term) => `"${term.en}" (use "${term.vi}")`))}.`;
const keptNamesMessage = (terms: StandardTerm[]) => `Name should stay in English: ${shortList(terms.map((term) => `"${term.en}"`))}.`;

/**
 * Rebuilds an english_term_left or proper_name_translated message for a subset of its terms, so the review audit can
 * drop the terms the glossary audit already reports. Returns null when none of the terms is left.
 */
export function restateStandardsFinding(
  code: 'english_term_left' | 'proper_name_translated',
  enTerms: readonly string[],
  standards: TranslationStandards = TRANSLATION_STANDARDS
): string | null {
  const terms = enTerms.flatMap((en) => standards.terms.filter((term) => term.en === en).slice(0, 1));
  if (terms.length === 0) return null;
  return code === 'english_term_left' ? englishLeftMessage(terms) : keptNamesMessage(terms);
}

// Standard spellings of the translated terms the source has, blanked before looking for replaced spellings.
function blankSourceTerms(source: string, lowerSource: string, target: string, lowerTarget: string, standards: TranslationStandards): string {
  return standards.terms
    .filter(
      (term) =>
        !keptEnglish(term) &&
        mentions(lowerTarget, spellingsOf(term).standard) &&
        mentions(lowerSource, spellingsOf(term).english) &&
        sourceHasTerm(term.en, source, term)
    )
    .reduce((text, term) => blankRanges(text, standardSpellingRanges(text, term)), target);
}

// Only names the source also has, in any accepted spelling ("Toddler Stuff" in a credits line), so a kept name in the
// target cannot hide a lone untranslated word.
function blankKeptEnglish(source: string, lowerSource: string, target: string, lowerTarget: string, standards: TranslationStandards): string {
  return standards.terms
    .filter(
      (term) =>
        keptEnglish(term) &&
        mentions(lowerTarget, spellingsOf(term).standard) &&
        mentions(lowerSource, spellingsOf(term).standard) &&
        hasStandardSpelling(source, term)
    )
    .reduce((text, term) => blankRanges(text, standardSpellingRanges(text, term)), target);
}
