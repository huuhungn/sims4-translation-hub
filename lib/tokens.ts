import tokenData from '@/data/tokens.json';

export interface TokenSuggestion {
  key: string;
  kind: 'token' | 'suffix';
  label: string;
  value: string;
  preview: string;
  group?: string;
  hint?: string;
}

type TokenDataset = {
  tokens: Array<{
    name: string;
    tokens: string[];
  }>;
  tokenHints: Record<string, string>;
  suffixes: string[];
};

const dataset = tokenData as TokenDataset;

export const TOKEN_GROUPS = dataset.tokens;
export const TOKEN_HINTS = dataset.tokenHints;
export const TOKEN_SUFFIXES = dataset.suffixes;

export const FLAT_TOKEN_SUGGESTIONS: TokenSuggestion[] = TOKEN_GROUPS.flatMap((group) =>
  group.tokens.map((token) => ({
    key: `token:${token}`,
    kind: 'token' as const,
    label: token,
    value: token,
    preview: `{0.${token}}`,
    group: group.name,
    hint: TOKEN_HINTS[token],
  }))
);

export const FLAT_SUFFIX_SUGGESTIONS: TokenSuggestion[] = TOKEN_SUFFIXES.map((suffix) => ({
  key: `suffix:${suffix}`,
  kind: 'suffix',
  label: suffix,
  value: suffix,
  preview: `|${suffix}`,
}));

export function buildTokenTemplate(token: string, slot = 0): string {
  return `{${slot}.${token}}`;
}

export function buildTokenSuffixTemplate(tokenTemplate: string, suffix: string): string {
  return tokenTemplate.endsWith('}')
    ? tokenTemplate.replace(/\}$/, `|${suffix}}`)
    : `${tokenTemplate}|${suffix}}`;
}

export function searchTokenSuggestions(query: string): TokenSuggestion[] {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) {
    return FLAT_TOKEN_SUGGESTIONS;
  }

  return FLAT_TOKEN_SUGGESTIONS.filter((item) => {
    return (
      item.label.toLowerCase().includes(normalizedQuery) ||
      item.group?.toLowerCase().includes(normalizedQuery) ||
      item.hint?.toLowerCase().includes(normalizedQuery)
    );
  });
}

export function searchSuffixSuggestions(query: string): TokenSuggestion[] {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) {
    return FLAT_SUFFIX_SUGGESTIONS;
  }

  return FLAT_SUFFIX_SUGGESTIONS.filter((item) => item.label.toLowerCase().includes(normalizedQuery));
}
