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
