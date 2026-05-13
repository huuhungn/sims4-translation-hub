import { formatGlossaryForPrompt, type GlossaryPromptEntry } from './glossary.service';
import { buildPronounAdvisoryContext } from './pronoun.service';
import { type DictionaryReferenceMatch } from './dictionary-reference-memory.service';
import {
  retrieveRagEvidence,
  type RagEvidenceItem,
  type RagRetrievalResult,
  type RagTimedOutSource,
  type RagContextCompleteness,
  getRagContextCompleteness,
} from './rag-retrieval.service';
import {
  searchGameKnowledge,
  formatGameKnowledgeForPrompt,
  type GameKnowledgeMatch,
} from './game-knowledge.service';
import {
  extractProtectedHtmlTags,
  extractProtectedTokens,
  formatProtectedSyntaxSummary,
} from '@/lib/protected-syntax';
import { env } from '@/lib/env';
import { getPackDisplayName } from '@/lib/sims-reference';
import { expandCategoryContext } from '@/lib/xml-context-extractor';
import type { SemanticTranslationMatch } from '@/types';
import type { SourceScopeKind } from '@/types';

const GAME_KNOWLEDGE_TIMEOUT_SKIP_TTL_MS = 60_000;
let skipGameKnowledgeUntil = 0;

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
  gameKnowledgeContext: string;
  contextText: string;
  approvedMemoryMatches: SemanticTranslationMatch[];
  exactDictionaryReferences: DictionaryReferenceMatch[];
  vectorDictionaryReferences: DictionaryReferenceMatch[];
  gameKnowledgeMatches: GameKnowledgeMatch[];
  retrievalTrace: RagRetrievalResult;
  selectedEvidence: RagEvidenceItem[];
  evidenceWarnings: string[];
  qualityWarnings: string[];
  operationalWarnings: string[];
  timedOutSources: RagTimedOutSource[];
  contextCompleteness: RagContextCompleteness;
  glossaryMatches: GlossaryPromptEntry[];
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
    translation.categoryTag
      ? `category: ${translation.categoryTag} (${expandCategoryContext(translation.categoryTag)})`
      : '',
  ].filter(Boolean).join('\n'));
}

function formatRulesForSource(englishText: string): string {
  const tags = extractProtectedHtmlTags(englishText);
  const tokens = extractProtectedTokens(englishText);
  const hasUiHighlightTags = tags.some((t) =>
    ['<b>', '<i>', '<u>', '</b>', '</i>', '</u>'].includes(t.toLowerCase())
  );
  const rules = [
    'Preserve protected syntax exactly and in the same order.',
    `HTML/XML tags: ${tags.length > 0 ? tags.join(' ') : 'None'}`,
    `Sims placeholders/tokens: ${tokens.length > 0 ? tokens.join(' ') : 'None'}`,
    formatProtectedSyntaxSummary(englishText),
    ...(hasUiHighlightTags ? [
      'TAG INTEGRATION: The Vietnamese text around each tag must integrate the tagged content seamlessly into one natural sentence. Do NOT translate a word outside the tag and then repeat it inside — this creates a stutter when rendered.',
      'UI TITLE CASE: Vietnamese text inside <b>/<i> tags that represents a game button, menu label, or named feature should use Title Case (capitalize first letter of each significant word).',
    ] : []),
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

function asPositiveTimeout(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 1000 ? parsed : fallback;
}

function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && /timed out/i.test(error.message);
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | null = null;
  const timeout = new Promise<T>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms.`)), timeoutMs);
  });

  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function buildGameKnowledgeContext(
  translation: AiContextTranslationInput,
  timeoutMs: number
): Promise<{ matches: GameKnowledgeMatch[]; context: string; warning: string | null; timedOutSource: RagTimedOutSource | null }> {
  if (Date.now() < skipGameKnowledgeUntil) {
    return { matches: [], context: 'None', warning: null, timedOutSource: null };
  }

  try {
    const { embedTextWithOllama } = await import('./context.service');
    const queryEmbedding = await embedTextWithOllama(translation.englishText, timeoutMs);
    if (!queryEmbedding || queryEmbedding.length === 0) {
      return { matches: [], context: 'None', warning: null, timedOutSource: null };
    }

    const matches = await searchGameKnowledge({
      queryEmbedding,
      packBoost: translation.dlcTag || translation.sourceScopeKey || null,
      categoryBoost: translation.categoryTag || null,
      limit: 3,
    });
    return { matches, context: formatGameKnowledgeForPrompt(matches), warning: null, timedOutSource: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const warning = isTimeoutError(error)
      ? `source_timeout:game_knowledge:${message}`
      : `source_failed:game_knowledge:${message}`;
    if (isTimeoutError(error)) {
      skipGameKnowledgeUntil = Date.now() + GAME_KNOWLEDGE_TIMEOUT_SKIP_TTL_MS;
    }
    console.warn('[AIContextPack] Failed to retrieve game knowledge context.', error);
    return {
      matches: [],
      context: 'None',
      warning,
      timedOutSource: warning.startsWith('source_timeout:')
        ? {
            label: 'game_knowledge',
            sourceTier: 'optional',
            sourceTimeoutMs: timeoutMs,
            warning,
          }
        : null,
    };
  }
}

export async function buildAiContextPack(
  translation: AiContextTranslationInput,
  options: BuildAiContextPackOptions = {}
): Promise<AiContextPack> {
  const contextTimeoutMs = asPositiveTimeout(options.vectorTimeoutMs, asPositiveTimeout(env.RAG_SOURCE_TIMEOUT_MS, 8_000));
  const [retrievalResult, pronounResult, gameKnowledgeResult] =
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
      withTimeout(
        buildGameKnowledgeContext(translation, contextTimeoutMs),
        contextTimeoutMs,
        'Game knowledge lookup'
      ).catch((error) => {
        const message = error instanceof Error ? error.message : String(error);
        if (isTimeoutError(error)) {
          skipGameKnowledgeUntil = Date.now() + GAME_KNOWLEDGE_TIMEOUT_SKIP_TTL_MS;
        }
        console.warn('[AIContextPack] Game knowledge lookup timed out or failed.', error);
        const warning = isTimeoutError(error)
          ? `source_timeout:game_knowledge:${message}`
          : `source_failed:game_knowledge:${message}`;
        return {
          matches: [],
          context: 'None',
          warning,
          timedOutSource: warning.startsWith('source_timeout:')
            ? {
                label: 'game_knowledge',
                sourceTier: 'optional' as const,
                sourceTimeoutMs: contextTimeoutMs,
                warning,
              }
            : null,
        };
      }),
    ]);
  const gameKnowledgeMatches = gameKnowledgeResult.matches;
  const gameKnowledgeContext = gameKnowledgeResult.context;
  const evidenceWarnings = [
    ...retrievalResult.evidenceWarnings,
    gameKnowledgeResult.warning,
  ].filter((warning): warning is string => Boolean(warning));
  const qualityWarnings = retrievalResult.qualityWarnings;
  const operationalWarnings = [
    ...retrievalResult.operationalWarnings,
    gameKnowledgeResult.warning,
  ].filter((warning): warning is string => Boolean(warning));
  const timedOutSources = [
    ...retrievalResult.timedOutSources,
    gameKnowledgeResult.timedOutSource,
  ].filter((source): source is RagTimedOutSource => Boolean(source));
  const contextCompleteness = getRagContextCompleteness({
    selectedEvidence: retrievalResult.selectedEvidence,
    qualityWarnings,
    operationalWarnings,
  });

  const glossaryText = formatGlossaryForPrompt(retrievalResult.glossaryMatches);
  const approvedMemory = formatApprovedMemory(retrievalResult.approvedMemoryMatches);
  const crossLocaleExactReferences = formatCrossLocaleExactReferences(retrievalResult.exactDictionaryReferences);
  const dictionaryContext = formatDictionaryReferences({
    vector: retrievalResult.vectorDictionaryReferences,
  });
  const candidateMemory = formatCandidateMemory(translation, retrievalResult.selectedEvidence);
  const contextText = [approvedMemory, crossLocaleExactReferences, dictionaryContext, candidateMemory, gameKnowledgeContext]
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
    gameKnowledgeContext,
    contextText,
    approvedMemoryMatches: retrievalResult.approvedMemoryMatches,
    exactDictionaryReferences: retrievalResult.exactDictionaryReferences,
    vectorDictionaryReferences: retrievalResult.vectorDictionaryReferences,
    gameKnowledgeMatches,
    retrievalTrace: retrievalResult,
    selectedEvidence: retrievalResult.selectedEvidence,
    evidenceWarnings,
    qualityWarnings,
    operationalWarnings,
    timedOutSources,
    contextCompleteness,
    glossaryMatches: retrievalResult.glossaryMatches,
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
    gameKnowledgeContext: pack.gameKnowledgeContext,
  };
}
