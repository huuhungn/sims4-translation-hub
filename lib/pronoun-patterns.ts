import pronounReplacements from '@/data/pronoun-replacements.json';

export interface PronounNormalizationChange {
  token: string;
  from: string;
  to: string;
}

type PronounReplacementSeed = {
  male: string;
  female: string;
  token: string;
  checked: boolean;
};

type PronounReplacementPattern = {
  token: string;
  regex: RegExp;
  resultTemplate: string;
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getCasingVariants(seed: PronounReplacementSeed) {
  return [
    {
      male: seed.male.toLowerCase(),
      female: seed.female.toLowerCase(),
      suffix: '',
    },
    {
      male: seed.male,
      female: seed.female,
      suffix: '|xxUpper',
    },
    {
      male: seed.male.toUpperCase(),
      female: seed.female.toUpperCase(),
      suffix: '|xxAllCaps',
    },
  ];
}

function buildPatterns(): PronounReplacementPattern[] {
  const seeds = pronounReplacements as PronounReplacementSeed[];
  return seeds.flatMap((seed) =>
    getCasingVariants(seed).flatMap((variant) => [
      {
        token: seed.token,
        regex: new RegExp(
          `\\{M(?<n>\\d+)\\.${escapeRegExp(variant.male)}\\}\\{F\\k<n>\\.${escapeRegExp(variant.female)}\\}`,
          'g'
        ),
        resultTemplate: `{#.${seed.token}${variant.suffix}}`,
      },
      {
        token: seed.token,
        regex: new RegExp(
          `\\{F(?<n>\\d+)\\.${escapeRegExp(variant.female)}\\}\\{M\\k<n>\\.${escapeRegExp(variant.male)}\\}`,
          'g'
        ),
        resultTemplate: `{#.${seed.token}${variant.suffix}}`,
      },
    ])
  );
}

const PRONOUN_PATTERNS = buildPatterns();

export function normalizePronounTokens(input: string): {
  text: string;
  changes: PronounNormalizationChange[];
} {
  let text = input;
  const changes: PronounNormalizationChange[] = [];

  for (const pattern of PRONOUN_PATTERNS) {
    text = text.replace(pattern.regex, (match, ...args) => {
      const groups = args.at(-1) as { n?: string } | undefined;
      const slot = groups?.n ?? '0';
      const nextValue = pattern.resultTemplate.replace('#', slot);
      changes.push({
        token: pattern.token,
        from: match,
        to: nextValue,
      });
      return nextValue;
    });
  }

  return { text, changes };
}

/**
 * Parses Sims 4 gender branching tokens (e.g., {M0.he}{F0.she}) and generates
 * two distinct text variants (male and female) for semantic embedding.
 * Returns null if no gender branching patterns are detected.
 */
export function generateGenderVariants(input: string): { male: string; female: string } | null {
  let hasGenderBranch = false;

  for (const pattern of PRONOUN_PATTERNS) {
    // Check if the input actually contains this pattern
    if (pattern.regex.test(input)) {
      hasGenderBranch = true;

      // We need to use string.replace with the RegExp object.
      // Since pattern.regex has the 'g' flag, we must reset lastIndex
      pattern.regex.lastIndex = 0;

      // To get male/female strings, we can look at the pattern source
      // The regex captures male in the pattern definition, but to properly
      // replace it, we can just replace the {M...}{F...} block with the respective match.
      // Wait, pattern.regex matches the full block. The match groups in the pattern are complicated.
      // Instead of parsing the regex, let's use a simpler regex for extracting M/F branches.
    }
  }

  if (!hasGenderBranch) return null;

  // Generic replacement for any {Mx.Text}{Fx.Text} or {Fx.Text}{Mx.Text}
  // This is safer than relying on the PRONOUN_PATTERNS which only matches known seeds.
  let maleTemp = input;
  let femaleTemp = input;

  const maleFirstRegex = /\{M(\d*)\.([^}]+)\}\{F\1\.([^}]+)\}/g;
  const femaleFirstRegex = /\{F(\d*)\.([^}]+)\}\{M\1\.([^}]+)\}/g;

  let match;
  let actuallyReplaced = false;

  // Process M first
  while ((match = maleFirstRegex.exec(input)) !== null) {
    actuallyReplaced = true;
    const fullMatch = match[0];
    const mText = match[2] ?? '';
    const fText = match[3] ?? '';
    maleTemp = maleTemp.replace(fullMatch, mText);
    femaleTemp = femaleTemp.replace(fullMatch, fText);
  }

  // Process F first
  while ((match = femaleFirstRegex.exec(input)) !== null) {
    actuallyReplaced = true;
    const fullMatch = match[0];
    const fText = match[2] ?? '';
    const mText = match[3] ?? '';
    maleTemp = maleTemp.replace(fullMatch, mText);
    femaleTemp = femaleTemp.replace(fullMatch, fText);
  }

  if (!actuallyReplaced) return null;

  return { male: maleTemp, female: femaleTemp };
}
