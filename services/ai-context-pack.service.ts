import { formatAcceptedVariants } from '@/lib/glossary-matching';
import { formatGlossaryForPrompt, type GlossaryPromptEntry } from './glossary.service';
import { buildPronounAdvisoryContext } from './pronoun.service';
import { type DictionaryReferenceMatch } from './dictionary-reference-memory.service';
import {
  retrieveRagEvidence,
  type RagEvidenceItem,
  type RagRetrievalResult,
  type RagTimedOutSource,
  type RagContextCompleteness,
  type RagLatencyBreakdown,
  type RagRetrievalPlan,
  type RagSourceCircuitBreaker,
  type RagRetrievalBudgetProfile,
  getRagContextCompleteness,
} from './rag-retrieval.service';
import {
  searchGameKnowledge,
  formatGameKnowledgeForPrompt,
  keepRelevantGameKnowledge,
  type GameKnowledgeMatch,
} from './game-knowledge.service';
import {
  extractProtectedHtmlTags,
  extractProtectedTokens,
  formatProtectedSyntaxSummary,
  hasGenderBranch,
} from '@/lib/protected-syntax';
import { env } from '@/lib/env';
import {
  getRagContextProfileInfo,
  getRagContextProfileSettings,
  type RagContextProfile,
} from '@/lib/rag-profile';
import { getPackDisplayName } from '@/lib/sims-reference';
import { expandCategoryContext } from '@/lib/xml-context-extractor';
import { formatGameStringContext, type GameStringContextInput } from '@/lib/game-string-context';
import { getGameStringContext } from './game-string-context.service';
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
  qualityHintsText: string;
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
  contextProfile: RagContextProfile;
  retrievalPlan: RagRetrievalPlan;
  latencyBreakdown: RagLatencyBreakdown & { contextBuildMs: number; gameKnowledgeMs: number };
  skippedOptionalSources: string[];
  cacheHits: string[];
  sourceCacheStats: RagRetrievalResult['sourceCacheStats'];
  qualityHints: string[];
  glossaryMatches: GlossaryPromptEntry[];
  rerankUsed: boolean;
}

export interface BuildAiContextPackOptions {
  vectorTimeoutMs?: number;
  action?: string;
  persistTrace?: boolean;
  includeSelfMemory?: boolean;
  sourceCircuitBreaker?: RagSourceCircuitBreaker;
  budgetProfile?: RagRetrievalBudgetProfile;
  forceSkipGameKnowledge?: boolean;
  forceSkipPronounAdvisory?: boolean;
  suppressCandidateMemory?: boolean;
}

function noneIfEmpty(value: string): string {
  return value.trim().length > 0 ? value.trim() : 'None';
}

function uniqueValues(values: string[]): string[] {
  return [...new Set(values.filter((value) => value.trim().length > 0))];
}

function formatSourceMeta(translation: AiContextTranslationInput, gameString: GameStringContextInput | null): string {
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
    ...formatGameStringContext(gameString, translation.englishText),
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
    ...(hasGenderBranch(englishText) ? [
      'BRANCHES: keep each branch ({M0.…}/{F0.…}, {S0.…}/{P0.…}, {T0.…}/{DAE0.…}) with the same letters and slot, but write the Vietnamese words inside (e.g. {M0.he}{F0.she} -> {M0.cậu ấy}{F0.cô ấy}, {M0.his}{F0.her} -> {M0.của cậu ấy}{F0.của cô ấy}, {S0.Cat}{P0.Cats} -> {S0.con mèo}{P0.con mèo}). Choose pronouns that fit the Sim and context. When the owner is the subject or obvious, leave out a possessive gender pair or write "mình"; drop the whole {M0.…}{F0.…} pair, never one branch, and keep noun and name branches.',
    ] : []),
    ...(/[\u2013\u2014]/.test(englishText) ? [
      'DASHES: write the keyboard hyphen "-" for every em dash or en dash in the source: " - " between clauses, "-" in ranges such as 1883-1920. Never output \u2014 or \u2013.',
    ] : []),
    ...(hasUiHighlightTags ? [
      'TAG INTEGRATION: The Vietnamese text around each tag must integrate the tagged content seamlessly into one natural sentence. Do NOT translate a word outside the tag and then repeat it inside; this creates a stutter when rendered.',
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

function isTitleCaseLikeSource(value: string): boolean {
  const words = value.match(/\p{L}[\p{L}\p{M}'\u2019.-]*/gu) ?? [];
  if (words.length === 0) return false;
  return words.every((word) => {
    const first = word.match(/\p{L}/u)?.[0] ?? '';
    return first.length > 0 && first === first.toLocaleUpperCase('vi-VN');
  });
}

function countLineBreaks(value: string): number {
  return (value.match(/\\r\\n|\\n|\\r|\r\n|\n|\r/g) ?? []).length;
}

function buildQualityHints(input: {
  translation: AiContextTranslationInput;
  glossaryMatches: GlossaryPromptEntry[];
  exactDictionaryReferences: DictionaryReferenceMatch[];
  selectedEvidence: RagEvidenceItem[];
  contextProfile: RagContextProfile;
}): string[] {
  const hints: string[] = [];
  const source = input.translation.englishText;
  const lockedTerms = input.glossaryMatches
    .slice(0, 6)
    .map((entry) => {
      const sameAsSource = entry.englishTerm.trim().toLowerCase() === entry.vietnameseTerm.trim().toLowerCase();
      return `${entry.englishTerm} => ${entry.vietnameseTerm}${formatAcceptedVariants(entry.acceptVariants)}${sameAsSource ? ' (preserve as source)' : ''}`;
    });
  if (lockedTerms.length > 0) {
    hints.push(`Locked glossary terms are authoritative: ${lockedTerms.join('; ')}.`);
  }

  const separatorCount = (source.match(/\s[-\u2013\u2014]\s/g) ?? []).length;
  if (separatorCount > 0) {
    hints.push(`Preserve ${separatorCount} structural separator(s) like " - " in the same order.`);
  }

  const lineBreakCount = countLineBreaks(source);
  if (lineBreakCount > 0) {
    hints.push(`Preserve ${lineBreakCount} source line-break marker(s) exactly, including escaped \\n when present.`);
  }

  const hasProtectedSyntax =
    extractProtectedHtmlTags(source).length > 0 ||
    extractProtectedTokens(source).length > 0 ||
    /§|Â§|https?:\/\/|\\r\\n|\\n|\\r|\r\n|\n|\r/.test(source);
  if (hasProtectedSyntax) {
    hints.push('Protected syntax is format-critical: tags, placeholders, Sims literals, URLs, and attributes must stay intact.');
  }

  if (
    input.contextProfile === 'compact_label' &&
    isTitleCaseLikeSource(source) &&
    source.match(/\p{L}/gu)
  ) {
    hints.push('Source is a compact Title Case UI/object label; prefer Vietnamese Title Case when it stays natural.');
  }

  if (input.exactDictionaryReferences.length > 0 && !input.selectedEvidence.some((item) => item.kind === 'approved_memory')) {
    hints.push('Exact references can explain meaning, but approved memory is still required for trusted auto-approve.');
  }

  return [...new Set(hints)];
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
): Promise<{ matches: GameKnowledgeMatch[]; context: string; warning: string | null; timedOutSource: RagTimedOutSource | null; latencyMs: number }> {
  const startedAt = Date.now();
  if (Date.now() < skipGameKnowledgeUntil) {
    return { matches: [], context: 'None', warning: null, timedOutSource: null, latencyMs: 0 };
  }

  try {
    const { embedTextWithOllama } = await import('./context.service');
    const queryEmbedding = await embedTextWithOllama(translation.englishText, timeoutMs);
    if (!queryEmbedding || queryEmbedding.length === 0) {
      return { matches: [], context: 'None', warning: null, timedOutSource: null, latencyMs: Date.now() - startedAt };
    }

    const matches = await searchGameKnowledge({
      queryEmbedding,
      packBoost: translation.dlcTag || translation.sourceScopeKey || null,
      categoryBoost: translation.categoryTag || null,
      contextTagsBoost: [
        translation.categoryTag ?? '',
        translation.dlcTag ?? '',
        translation.sourceScopeKey ?? '',
      ],
      limit: 3,
    }).then(keepRelevantGameKnowledge);
    return { matches, context: formatGameKnowledgeForPrompt(matches), warning: null, timedOutSource: null, latencyMs: Date.now() - startedAt };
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
      latencyMs: Date.now() - startedAt,
    };
  }
}

export async function buildAiContextPack(
  translation: AiContextTranslationInput,
  options: BuildAiContextPackOptions = {}
): Promise<AiContextPack> {
  const startedAt = Date.now();
  const defaultSourceTimeoutMs = asPositiveTimeout(env.RAG_SOURCE_TIMEOUT_MS, 8_000);
  const contextTimeoutMs = asPositiveTimeout(
    options.budgetProfile?.gameKnowledgeTimeoutMs,
    asPositiveTimeout(options.vectorTimeoutMs, defaultSourceTimeoutMs)
  );
  const profileInfo = getRagContextProfileInfo(translation.englishText);
  const profileSettings = getRagContextProfileSettings(profileInfo);
  const forceSkipGameKnowledge = options.forceSkipGameKnowledge === true;
  const forceSkipPronounAdvisory = options.forceSkipPronounAdvisory === true;
  const skipGameKnowledge = forceSkipGameKnowledge || !profileSettings.allowGameKnowledge;
  const [retrievalResult, pronounResult, gameKnowledgeResult, gameStringContext] =
    await Promise.all([
      retrieveRagEvidence(translation, {
        action: options.action,
        persistTrace: options.persistTrace,
        vectorTimeoutMs: options.vectorTimeoutMs,
        includeSelfMemory: options.includeSelfMemory,
        sourceCircuitBreaker: options.sourceCircuitBreaker,
        budgetProfile: options.budgetProfile,
      }),
      forceSkipPronounAdvisory
        ? Promise.resolve('None')
        : buildPronounAdvisoryContext(translation.englishText).catch((error) => {
            console.warn('[AIContextPack] Failed to load pronoun guidance.', error);
            return 'None';
          }),
      skipGameKnowledge
        ? Promise.resolve({
            matches: [],
            context: 'None',
            warning: null,
            timedOutSource: null,
            latencyMs: 0,
          })
        : withTimeout(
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
              latencyMs: contextTimeoutMs,
            };
          }),
      getGameStringContext(translation.instanceId).catch((error) => {
        console.warn('[AIContextPack] Failed to load game string context.', error);
        return null;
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
  const skippedOptionalSources = [
    ...retrievalResult.skippedOptionalSources,
    ...(skipGameKnowledge ? ['game_knowledge'] : []),
  ];
  const routingReasons = [
    ...(retrievalResult.retrievalPlan.routingReasons ?? []),
    ...(skipGameKnowledge
      ? [
          forceSkipGameKnowledge
            ? 'game_knowledge skipped: evaluation latency budget'
            : `game_knowledge skipped: ${profileInfo.reason}`,
        ]
      : []),
    ...(forceSkipPronounAdvisory ? ['pronoun_advisory skipped: evaluation latency budget'] : []),
  ];
  const latencyBreakdown = {
    ...retrievalResult.latencyBreakdown,
    gameKnowledgeMs: gameKnowledgeResult.latencyMs,
    contextBuildMs: Date.now() - startedAt,
  };

  const glossaryText = formatGlossaryForPrompt(retrievalResult.glossaryMatches);
  const approvedMemory = formatApprovedMemory(retrievalResult.approvedMemoryMatches);
  const crossLocaleExactReferences = formatCrossLocaleExactReferences(retrievalResult.exactDictionaryReferences);
  const dictionaryContext = formatDictionaryReferences({
    vector: retrievalResult.vectorDictionaryReferences,
  });
  const qualityHints = buildQualityHints({
    translation,
    glossaryMatches: retrievalResult.glossaryMatches,
    exactDictionaryReferences: retrievalResult.exactDictionaryReferences,
    selectedEvidence: retrievalResult.selectedEvidence,
    contextProfile: retrievalResult.contextProfile,
  });
  const qualityHintsText = qualityHints.length > 0
    ? qualityHints.map((hint, index) => `${index + 1}. ${hint}`).join('\n')
    : 'None';
  const candidateMemory = options.suppressCandidateMemory
    ? 'None'
    : formatCandidateMemory(translation, retrievalResult.selectedEvidence);
  const contextText = [approvedMemory, crossLocaleExactReferences, dictionaryContext, candidateMemory, gameKnowledgeContext]
    .filter((value) => !/^None( available)?$/.test(value.trim()))
    .join('\n\n') || 'None';

  return {
    sourceMeta: formatSourceMeta(translation, gameStringContext),
    formatRules: formatRulesForSource(translation.englishText),
    glossaryText,
    approvedMemory,
    crossLocaleExactReferences,
    dictionaryContext,
    qualityHintsText,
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
    contextProfile: retrievalResult.contextProfile,
    retrievalPlan: {
      ...retrievalResult.retrievalPlan,
      skippedOptionalSources,
      routingReasons,
    },
    latencyBreakdown,
    skippedOptionalSources,
    cacheHits: retrievalResult.cacheHits,
    sourceCacheStats: retrievalResult.sourceCacheStats,
    qualityHints,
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
    qualityHintsText: pack.qualityHintsText,
    candidateMemory: pack.candidateMemory,
    glossaryText: pack.glossaryText,
    pronounContext: pack.pronounContext,
    gameKnowledgeContext: pack.gameKnowledgeContext,
  };
}
