import { formatGlossaryForPrompt } from './glossary.service';
import { buildPronounAdvisoryContext } from './pronoun.service';
import { type DictionaryReferenceMatch } from './dictionary-reference-memory.service';
import {
  retrieveRagEvidence,
  type RagEvidenceItem,
  type RagRetrievalResult,
} from './rag-retrieval.service';
import {
  extractProtectedHtmlTags,
  extractProtectedTokens,
  formatProtectedSyntaxSummary,
} from '@/lib/protected-syntax';
import { getPackDisplayName } from '@/lib/sims-reference';
import type { SemanticTranslationMatch } from '@/types';
import type { SourceScopeKind } from '@/types';

export interface AiContextTranslationInput {
  id?: number;
  instanceId: string;
  projectId?: string | null;
  fileId?: string | null;
  sourceScopeKind?: SourceScopeKind | null;
  sourceScopeKey?: string | null;
  sourceLabel?: string | null;
  dlcTag?: string | null;
  categoryTag?: string | null;
  englishText: string;
  vietnameseText?: string | null;
  aiSuggestion?: string | null;
  candidates?: string[] | null;
}

export interface AiContextPack {
  sourceMeta: string;
  formatRules: string;
  glossaryText: string;
  approvedMemory: string;
  crossLocaleExactReferences: string;
  dictionaryContext: string;
  candidateMemory: string;
  pronounContext: string;
  contextText: string;
  approvedMemoryMatches: SemanticTranslationMatch[];
  exactDictionaryReferences: DictionaryReferenceMatch[];
  vectorDictionaryReferences: DictionaryReferenceMatch[];
  retrievalTrace: RagRetrievalResult;
  selectedEvidence: RagEvidenceItem[];
  evidenceWarnings: string[];
  rerankUsed: boolean;
}

export interface BuildAiContextPackOptions {
  vectorTimeoutMs?: number;
  action?: string;
  persistTrace?: boolean;
}

function noneIfEmpty(value: string): string {
  return value.trim().length > 0 ? value.trim() : 'None';
}

function uniqueValues(values: string[]): string[] {
  return [...new Set(values.filter((value) => value.trim().length > 0))];
}

function formatSourceMeta(translation: AiContextTranslationInput): string {
  const pack = translation.dlcTag || translation.sourceScopeKey || 'BASE_GAME';
  const packLabel = getPackDisplayName(pack) || pack;
  return noneIfEmpty([
    `translationId: ${translation.id ?? 'unknown'}`,
    `instanceId: ${translation.instanceId}`,
    `pack: ${pack} (${packLabel})`,
    `sourceScope: ${translation.sourceScopeKind ?? 'pack'}:${translation.sourceScopeKey ?? pack}`,
    translation.sourceLabel ? `sourceLabel: ${translation.sourceLabel}` : '',
    translation.categoryTag ? `category: ${translation.categoryTag}` : '',
  ].filter(Boolean).join('\n'));
}

function formatRulesForSource(englishText: string): string {
  const tags = extractProtectedHtmlTags(englishText);
  const tokens = extractProtectedTokens(englishText);
  const rules = [
    'Preserve protected syntax exactly and in the same order.',
    `HTML/XML tags: ${tags.length > 0 ? tags.join(' ') : 'None'}`,
    `Sims placeholders/tokens: ${tokens.length > 0 ? tokens.join(' ') : 'None'}`,
    formatProtectedSyntaxSummary(englishText),
  ];

  return rules.join('\n');
}

function formatApprovedMemory(
  matches: SemanticTranslationMatch[]
): string {
  if (matches.length === 0) return 'None';

  return matches
    .map((match, index) => {
      const scope = match.sourceScopeKey || match.dlcTag || 'global';
      return [
        `${index + 1}. [approved | distance ${match.distance.toFixed(4)} | scope ${scope}]`,
        `EN: ${match.englishText}`,
        `VI: ${match.vietnameseText}`,
      ].join('\n');
    })
    .join('\n\n');
}

function formatCrossLocaleExactReferences(matches: DictionaryReferenceMatch[]): string {
  if (matches.length === 0) return 'None';

  const lines = matches.map((match) => (
    `[cross-locale-exact:reference-only:${match.locale} | pack ${match.pack} | instance ${match.instanceId}] ${match.text}`
  ));

  return [
    'Same-instance cross-locale references are reference-only context clues. Use them for tone, Simlish, and official localization intent; never copy non-Vietnamese text or use it alone for auto-approval.',
    ...lines,
  ].join('\n');
}

function formatDictionaryReferences(input: {
  vector: DictionaryReferenceMatch[];
}): string {
  const seen = new Set<string>();
  const lines: string[] = [];

  for (const match of input.vector) {
    if (seen.has(match.sourceId)) continue;
    const label = match.matchType === 'lexical' ? 'dictionary-lexical' : 'dictionary-vector';
    const distance = match.distance === null ? 'n/a' : match.distance.toFixed(4);
    lines.push(
      `[${label}:${match.locale} | distance ${distance} | pack ${match.pack} | instance ${match.instanceId}] ${match.text}`
    );
  }

  if (lines.length === 0) return 'None';

  return [
    'Dictionary references are context clues only. Non-Vietnamese rows explain meaning; do not copy them.',
    ...lines,
  ].join('\n');
}

function formatCandidateMemory(translation: AiContextTranslationInput, selectedEvidence: RagEvidenceItem[]): string {
  const selectedCandidates = selectedEvidence
    .filter((item) => item.kind === 'candidate')
    .map((item) => item.vietnameseText ?? item.referenceText);
  const candidates = uniqueValues(selectedCandidates.length > 0 ? selectedCandidates : [
    ...(translation.candidates ?? []),
    translation.vietnameseText ?? '',
    translation.aiSuggestion ?? '',
  ]);

  if (candidates.length === 0) return 'None';

  return candidates
    .slice(0, 12)
    .map((candidate, index) => `${index + 1}. [candidate:unapproved] ${candidate}`)
    .join('\n');
}

export async function buildAiContextPack(
  translation: AiContextTranslationInput,
  options: BuildAiContextPackOptions = {}
): Promise<AiContextPack> {
  const [retrievalResult, pronounResult] =
    await Promise.all([
      retrieveRagEvidence(translation, {
        action: options.action,
        persistTrace: options.persistTrace,
        vectorTimeoutMs: options.vectorTimeoutMs,
      }),
      buildPronounAdvisoryContext(translation.englishText).catch((error) => {
        console.warn('[AIContextPack] Failed to load pronoun guidance.', error);
        return 'None';
      }),
    ]);

  const glossaryText = formatGlossaryForPrompt(retrievalResult.glossaryMatches);
  const approvedMemory = formatApprovedMemory(retrievalResult.approvedMemoryMatches);
  const crossLocaleExactReferences = formatCrossLocaleExactReferences(retrievalResult.exactDictionaryReferences);
  const dictionaryContext = formatDictionaryReferences({
    vector: retrievalResult.vectorDictionaryReferences,
  });
  const candidateMemory = formatCandidateMemory(translation, retrievalResult.selectedEvidence);
  const contextText = [approvedMemory, crossLocaleExactReferences, dictionaryContext, candidateMemory]
    .filter((value) => value !== 'None')
    .join('\n\n') || 'None';

  return {
    sourceMeta: formatSourceMeta(translation),
    formatRules: formatRulesForSource(translation.englishText),
    glossaryText,
    approvedMemory,
    crossLocaleExactReferences,
    dictionaryContext,
    candidateMemory,
    pronounContext: pronounResult || 'None',
    contextText,
    approvedMemoryMatches: retrievalResult.approvedMemoryMatches,
    exactDictionaryReferences: retrievalResult.exactDictionaryReferences,
    vectorDictionaryReferences: retrievalResult.vectorDictionaryReferences,
    retrievalTrace: retrievalResult,
    selectedEvidence: retrievalResult.selectedEvidence,
    evidenceWarnings: retrievalResult.evidenceWarnings,
    rerankUsed: retrievalResult.rerank.used,
  };
}

export function aiContextPackToPromptValues(translation: AiContextTranslationInput, pack: AiContextPack) {
  return {
    englishText: translation.englishText,
    contextText: pack.contextText,
    sourceMeta: pack.sourceMeta,
    formatRules: pack.formatRules,
    approvedMemory: pack.approvedMemory,
    crossLocaleExactReferences: pack.crossLocaleExactReferences,
    dictionaryContext: pack.dictionaryContext,
    candidateMemory: pack.candidateMemory,
    glossaryText: pack.glossaryText,
    pronounContext: pack.pronounContext,
  };
}
