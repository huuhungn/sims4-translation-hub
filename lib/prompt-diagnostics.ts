import {
  DEFAULT_EVALUATION_PROMPT,
  DEFAULT_FALLBACK_PROMPT,
  PROMPT_RECOMMENDED_VERSION,
} from '@/lib/prompt-defaults';

export type PromptDiagnosticSeverity = 'ok' | 'warning';

export type PromptDiagnosticItem = {
  key: string;
  label: string;
  ok: boolean;
  severity: PromptDiagnosticSeverity;
  detail: string;
};

export type PromptDiffPreview = {
  matchesRecommended: boolean;
  currentLength: number;
  recommendedLength: number;
  firstDifferenceIndex: number | null;
  currentExcerpt: string;
  recommendedExcerpt: string;
};

export type PromptQualityDiagnostics = {
  recommendedVersion: string;
  evaluation: {
    requiredConcepts: PromptDiagnosticItem[];
    missingCount: number;
  };
  fallback: {
    requiredPlaceholders: PromptDiagnosticItem[];
    missingCount: number;
  };
  recommendedDiff: {
    evaluation: PromptDiffPreview;
    fallback: PromptDiffPreview;
    differsFromRecommended: boolean;
  };
  warnings: string[];
};

const REQUIRED_EVALUATION_CONCEPTS: Array<{
  key: string;
  label: string;
  patternGroups: RegExp[][];
  detail: string;
}> = [
  {
    key: 'source_copy',
    label: 'Source-copy / English-dominant block',
    patternGroups: [
      [/source[- ]?copy/i, /copying English source/i],
      [/English[- ]dominant/i, /English[- ]heavy/i],
      [/mixed English\/Vietnamese/i, /mixed[- ]language/i, /mixed English/i],
    ],
    detail: 'Evaluation must explicitly penalize source copy, English-heavy, and mixed-language candidates.',
  },
  {
    key: 'protected_syntax',
    label: 'Protected syntax',
    patternGroups: [
      [/protected syntax/i, /tags/i, /placeholders/i],
      [/line breaks/i, /§/, /Sims currency/i, /color-control/i],
    ],
    detail: 'Evaluation must require exact preservation of tags, placeholders, § literals, and line breaks.',
  },
  {
    key: 'locked_glossary',
    label: 'Locked glossary',
    patternGroups: [[/locked glossary/i, /locked terms/i, /glossary terms/i]],
    detail: 'Evaluation must treat locked glossary terms as mandatory evidence.',
  },
  {
    key: 'rag_trust_tiers',
    label: 'RAG trust tiers',
    patternGroups: [
      [/High-trust evidence/i, /trust tier/i, /approved Vietnamese memory/i],
      [/Reference-only evidence/i, /reference-only/i, /dictionary semantic/i, /cross-locale/i],
    ],
    detail: 'Evaluation must separate approved memory from reference-only dictionary/cross-locale context.',
  },
  {
    key: 'grounding_hallucination',
    label: 'Grounded reasoning',
    patternGroups: [
      [/Grounding/i, /Grounded/i],
      [/reasoning/i, /candidate/i],
      [/hallucinat/i, /absent from the candidate/i, /not found in candidate/i, /actually appears in that candidate/i],
    ],
    detail: 'Evaluation reasoning must not cite Vietnamese phrases absent from the candidate.',
  },
  {
    key: 'tag_adjacent_redundancy',
    label: 'Tag-adjacent redundancy',
    patternGroups: [
      [/TAG-ADJACENT REDUNDANCY/i, /tag-adjacent/i],
      [/Mental Render Test/i, /stutter/i, /repeat/i],
    ],
    detail: 'Evaluation must catch duplicate wording around inline tags.',
  },
];

const REQUIRED_FALLBACK_PLACEHOLDERS = [
  '{englishText}',
  '{formatRules}',
  '{glossaryText}',
  '{approvedMemory}',
  '{dictionaryContext}',
  '{qualityHintsText}',
] as const;

function normalizePrompt(value: string): string {
  return value.replace(/\r\n/g, '\n').trim();
}

function buildConceptDiagnostic(input: {
  prompt: string;
  key: string;
  label: string;
  patternGroups: RegExp[][];
  detail: string;
}): PromptDiagnosticItem {
  const ok = input.patternGroups.every((group) => group.some((pattern) => pattern.test(input.prompt)));
  return {
    key: input.key,
    label: input.label,
    ok,
    severity: ok ? 'ok' : 'warning',
    detail: ok ? 'Present.' : input.detail,
  };
}

function buildPlaceholderDiagnostic(prompt: string, placeholder: string): PromptDiagnosticItem {
  const ok = prompt.includes(placeholder);
  return {
    key: placeholder,
    label: placeholder,
    ok,
    severity: ok ? 'ok' : 'warning',
    detail: ok ? 'Present.' : `Fallback generation cannot receive ${placeholder} unless this placeholder is present.`,
  };
}

function firstDifferenceIndex(left: string, right: string): number | null {
  const max = Math.max(left.length, right.length);
  for (let index = 0; index < max; index += 1) {
    if (left[index] !== right[index]) return index;
  }
  return null;
}

function excerptAround(value: string, index: number | null): string {
  if (index === null) return '';
  const start = Math.max(0, index - 80);
  const end = Math.min(value.length, index + 180);
  return value.slice(start, end).replace(/\s+/g, ' ').trim();
}

function buildDiffPreview(current: string, recommended: string): PromptDiffPreview {
  const normalizedCurrent = normalizePrompt(current);
  const normalizedRecommended = normalizePrompt(recommended);
  const firstDiff = firstDifferenceIndex(normalizedCurrent, normalizedRecommended);
  return {
    matchesRecommended: firstDiff === null,
    currentLength: normalizedCurrent.length,
    recommendedLength: normalizedRecommended.length,
    firstDifferenceIndex: firstDiff,
    currentExcerpt: excerptAround(normalizedCurrent, firstDiff),
    recommendedExcerpt: excerptAround(normalizedRecommended, firstDiff),
  };
}

export function buildPromptQualityDiagnostics(input: {
  evaluationPrompt: string;
  fallbackPrompt: string;
  recommendedEvaluationPrompt?: string;
  recommendedFallbackPrompt?: string;
}): PromptQualityDiagnostics {
  const recommendedEvaluationPrompt = input.recommendedEvaluationPrompt ?? DEFAULT_EVALUATION_PROMPT;
  const recommendedFallbackPrompt = input.recommendedFallbackPrompt ?? DEFAULT_FALLBACK_PROMPT;
  const evaluationItems = REQUIRED_EVALUATION_CONCEPTS.map((concept) =>
    buildConceptDiagnostic({
      prompt: input.evaluationPrompt,
      ...concept,
    })
  );
  const fallbackItems = REQUIRED_FALLBACK_PLACEHOLDERS.map((placeholder) =>
    buildPlaceholderDiagnostic(input.fallbackPrompt, placeholder)
  );
  const evaluationDiff = buildDiffPreview(input.evaluationPrompt, recommendedEvaluationPrompt);
  const fallbackDiff = buildDiffPreview(input.fallbackPrompt, recommendedFallbackPrompt);
  const warnings = [
    ...evaluationItems.filter((item) => !item.ok).map((item) => `Evaluation prompt missing: ${item.label}`),
    ...fallbackItems.filter((item) => !item.ok).map((item) => `Fallback prompt missing placeholder: ${item.label}`),
  ];

  return {
    recommendedVersion: PROMPT_RECOMMENDED_VERSION,
    evaluation: {
      requiredConcepts: evaluationItems,
      missingCount: evaluationItems.filter((item) => !item.ok).length,
    },
    fallback: {
      requiredPlaceholders: fallbackItems,
      missingCount: fallbackItems.filter((item) => !item.ok).length,
    },
    recommendedDiff: {
      evaluation: evaluationDiff,
      fallback: fallbackDiff,
      differsFromRecommended: !evaluationDiff.matchesRecommended || !fallbackDiff.matchesRecommended,
    },
    warnings,
  };
}
