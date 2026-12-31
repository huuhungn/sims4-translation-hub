import { setImmediate as yieldToEventLoop } from 'node:timers/promises';
import { and, asc, eq, gt, inArray, sql } from 'drizzle-orm';
import { db } from '../../db';
import { glossary, translations } from '../../db/schema';
import { normalizeComparableText, stripVietnameseMarks } from '../../domain/evaluation/known-term-policies';
import { compareProtectedSyntax, stripProtectedSyntax } from '../../domain/text/protected-syntax';
import { loadLocalEnvFile } from '../../lib/env-loader';
import { EVALUATION_VERSION, buildEvaluationPromptHash, isCandidateScoreStale, type EvaluationFreshnessContext } from '../../lib/evaluation-metadata';
import { decodeSimsText } from '../../lib/textUtils';
import { buildGlossaryAudit, type ReviewGlossaryEntry } from '../../lib/translation-review-audit';
import type { CandidateScore } from '../../types';
import { inspectTranslationCandidate } from '../evaluation.service';
import { getConfiguredEvaluationChatModelName } from '../ollama.service';
import { getActivePrompts } from '../prompt.service';
import { currentSourceTextAtReviewSql } from '../source-snapshot.service';

type ApprovedSweepReason =
  | 'empty_approved_text'
  | 'low_information_approved_text'
  | 'source_copy'
  | 'english_dominant'
  | 'mixed_language'
  | 'protected_syntax_mismatch'
  | 'locked_glossary_missing'
  | 'missing_candidate_score'
  | 'stale_candidate_score';

type ApprovedSweepSeverity = 'pass' | 'warning' | 'severe';

type ApprovedSweepRow = {
  id: number;
  projectId: string | null;
  sourceScopeKey: string;
  dlcTag: string | null;
  englishText: string;
  /** The row's `english_text`, which its scores were made for, when `englishText` is the current source. */
  storedEnglishText?: string;
  vietnameseText: string;
  candidateScores: CandidateScore[] | null;
};

export type ApprovedQualityFinding = {
  translationId: number;
  severity: ApprovedSweepSeverity;
  reasons: ApprovedSweepReason[];
  severeReasons: ApprovedSweepReason[];
  warningReasons: ApprovedSweepReason[];
  sourcePreview: string;
  approvedPreview: string;
  languageStatus: string;
  formatStatus: string;
  riskFlags: string[];
  lockedMissing: string[];
  autoApproveBlockedReason: string | null;
  staleCandidateScore: boolean;
  needsRepair: boolean;
};

export type ApprovedQualityAuditResult = {
  auditedCount: number;
  passedCount: number;
  flaggedCount: number;
  severeCount: number;
  warningCount: number;
  topReasons: Array<{ reason: string; count: number }>;
  findings: ApprovedQualityFinding[];
  generatedAt: string;
};

// The audit runs inside the web process: it reads pages of rows and gives the event loop a turn after each time slice.
const AUDIT_PAGE_ROWS = 500;
const AUDIT_SLICE_MS = 20;

function preview(value: string, maxLength = 180): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength)}...` : normalized;
}

function normalizedText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function hasVietnameseSignal(value: string): boolean {
  return /[ăâđêôơưáàảãạấầẩẫậắằẳẵặéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵ]/iu.test(value);
}

function normalizeLatinToken(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[Đđ]/g, 'd')
    .toLocaleLowerCase('en-US')
    .replace(/[^a-z0-9]+/g, '');
}

function getLatinWords(value: string): string[] {
  return value.match(/[A-Za-zÀ-ỹĐđ][A-Za-zÀ-ỹĐđ'\u2019.-]*/g) ?? [];
}

function wordSet(words: string): Set<string> {
  return new Set(words.trim().split(/\s+/).filter(Boolean));
}

const APPROVED_AUDIT_VIETNAMESE_ROMANIZED_WORDS = wordSet(`
  ai am an anh ao ban bat be bo boi bon buoc cac cai cam can cap cau cha chan chao cho choi chua cua
  cuoc cuu da dac dang dat day de den di diem dinh do doi duoc gia giam ghim gin giu giup ham hay hien
  ho hoc hoi hon huu ich kha khi khoa khong khu ky la lai lam lap len lo luc luu ly ma mau meo mo mot muc
  nao nay nghe nghiep nguoi nhan nhat nhieu nhiem nhu nhung nu pha phien qua quan sang sau se sim sims su
  tam tang tay that thay the thi thich thoai thoi thong thu tich tiep tin toc toi trang trong tro trung tu
  tuc van vao va ve viec vong vui xa xem xoay
`);

const APPROVED_AUDIT_ALLOWED_LOANWORDS = wordSet(`
  bar beta camera cas dlc dj dna ea gps gsi gym hip hop internet legacy menu npc rgb sim sims simcity spa ui vip
`);

const APPROVED_AUDIT_SOURCE_COPY_BLOCKLIST = wordSet(`
  a all and are before camera can create customize game in into is make moving neighborhood personality review
  sim sims the their this to
`);

const APPROVED_AUDIT_PROPER_NAME_CONNECTOR_WORDS = new Set(['and', 'de', 'del', 'of', 'the', 'van', 'von', 'x']);

function hasApprovedAuditVietnameseSignal(value: string): boolean {
  if (hasVietnameseSignal(value)) return true;
  const words = getLatinWords(value).map(normalizeLatinToken).filter(Boolean);
  if (words.length === 0) return false;
  const vietnameseWords = words.filter((word) => APPROVED_AUDIT_VIETNAMESE_ROMANIZED_WORDS.has(word));
  return vietnameseWords.length > 0 && vietnameseWords.length / words.length >= 0.25;
}

function isKnownVietnameseOrLoanwordToken(value: string): boolean {
  const token = normalizeLatinToken(value);
  return APPROVED_AUDIT_VIETNAMESE_ROMANIZED_WORDS.has(token) || APPROVED_AUDIT_ALLOWED_LOANWORDS.has(token);
}

function sourceContainsTitleToken(sourceText: string, token: string): boolean {
  const normalizedToken = normalizeLatinToken(token);
  if (!normalizedToken) return false;
  return getLatinWords(sourceText).some((sourceWord) => {
    if (normalizeLatinToken(sourceWord) !== normalizedToken) return false;
    return /^[A-Z0-9][A-Za-z0-9'\u2019.-]*$/.test(sourceWord) || /^[A-Z0-9]{2,}$/.test(sourceWord);
  });
}

function targetEnglishRemainderIsAllowed(sourceText: string, targetText: string): boolean {
  if (!hasApprovedAuditVietnameseSignal(targetText)) return false;
  const residualWords = getLatinWords(targetText).filter((word) => !isKnownVietnameseOrLoanwordToken(word));
  return residualWords.length === 0 || residualWords.every((word) => sourceContainsTitleToken(sourceText, word));
}

function isNonTranslatableProtectedOrSymbolCopy(sourceText: string, targetText: string): boolean {
  const source = normalizedText(sourceText);
  const target = normalizedText(targetText);
  if (!source || source !== target) return false;
  const withoutProtected = source
    .replace(/https?:\/\/\S+/giu, ' ')
    .replace(/<[^>]+>/gu, ' ')
    .replace(/\{[^}]+\}/gu, ' ')
    .replace(/%\w+/gu, ' ')
    .replace(/\[[^\[\]\s]+\]/gu, ' ')
    .replace(/\\r\\n|\\n|\\r|\r\n|\n|\r/g, ' ');
  const words = getLatinWords(withoutProtected);
  if (words.length === 0) return true;
  if (source.length > 72) return false;
  const hasLowercase = /[a-z]/.test(source);
  if (!hasLowercase && /^[A-Z0-9\s,!?'.:\-]+$/.test(source)) {
    return words.every((word) => !APPROVED_AUDIT_SOURCE_COPY_BLOCKLIST.has(normalizeLatinToken(word)));
  }
  return false;
}

function isNonLanguageExactCopy(sourceText: string, targetText: string): boolean {
  const source = normalizedText(sourceText);
  const target = normalizedText(targetText);
  return Boolean(source && source === target && !/\p{L}/u.test(source));
}

/** Names of game assets (arrowGEN_01, "barPro2x1_EP03GEN placeholder description") that the game keeps in English on purpose. */
function isInternalNameExactCopy(sourceText: string, targetText: string): boolean {
  const source = normalizedText(sourceText);
  if (!source || source !== normalizedText(targetText)) return false;
  // The name leads and at most two words follow ("placeholder name", "set1"), so a sentence that mentions one is still reported.
  return /^(?:\(debug\) )?(?:[\w/]*[a-z0-9]_[a-z0-9]\S*(?: \S+){0,2}|\w+ placeholder (?:name|desc(?:ription)?))$/i.test(source);
}

function isProtectedOnlyExactCopy(sourceText: string, targetText: string): boolean {
  const source = normalizedText(sourceText);
  const target = normalizedText(targetText);
  if (!source || source !== target) return false;
  const withoutProtected = source
    .replace(/https?:\/\/\S+/giu, ' ')
    .replace(/<[^>]+>/gu, ' ')
    .replace(/\{[^}]+\}/gu, ' ')
    .replace(/%\w+/gu, ' ')
    .replace(/\[[^\[\]\s]+\]/gu, ' ')
    .replace(/\\r\\n|\\n|\\r|\r\n|\n|\r/g, ' ')
    .trim();
  return withoutProtected.length === 0;
}

function isTranslatedMakeCommandWithPreservedName(sourceText: string, targetText: string): boolean {
  const source = normalizedText(sourceText);
  const target = normalizedText(targetText);
  if (!/^make\s+/i.test(source) || !/^pha\s+/i.test(target)) return false;
  return normalizeLatinToken(source.replace(/^make\s+/i, '')) === normalizeLatinToken(target.replace(/^pha\s+/i, ''));
}

function isLikelyApprovedAuditProperNameCopy(sourceText: string, targetText: string): boolean {
  const source = normalizedText(sourceText);
  const target = normalizedText(targetText);
  if (!source || source !== target || source.length > 72) return false;
  if (/[.!?;:]/.test(source)) return false;
  const words = getLatinWords(source);
  if (words.length === 0 || words.length > 6) return false;
  let strongProperNameWords = 0;
  for (const word of words) {
    const normalizedWord = normalizeLatinToken(word);
    if (!normalizedWord) return false;
    if (APPROVED_AUDIT_PROPER_NAME_CONNECTOR_WORDS.has(normalizedWord)) continue;
    if (normalizedWord === 'sims') continue;
    if (APPROVED_AUDIT_SOURCE_COPY_BLOCKLIST.has(normalizedWord)) return false;
    const cleanedWord = word.replace(/[.'\u2019-]/g, '');
    const looksProper =
      /^[A-Z][a-z]+(?:[A-Z][A-Za-z]+)+$/.test(cleanedWord) ||
      /^[A-Z][a-z]+$/.test(cleanedWord) ||
      /^[A-Z]{2,}$/.test(cleanedWord);
    if (!looksProper) return false;
    strongProperNameWords += 1;
  }
  return strongProperNameWords > 0;
}

function isShortLabelLike(value: string): boolean {
  const text = normalizedText(value);
  if (!text || text.length > 64) return false;
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length > 7) return false;
  return !/[.!?。！？]/u.test(text);
}

function isApprovedAuditLowInformationException(sourceText: string, targetText: string): boolean {
  const source = normalizedText(sourceText);
  const target = normalizedText(targetText);
  if (!target) return false;
  if (isNonLanguageExactCopy(source, target)) return true;
  const sourceWords = getLatinWords(source).filter(Boolean);
  const targetWords = getLatinWords(target).filter(Boolean);
  return sourceWords.length <= 2 && targetWords.length <= 2 && hasApprovedAuditVietnameseSignal(target);
}

function shouldDowngradeLanguageGuardForShortLabel(sourceText: string, targetText: string): boolean {
  if (!isShortLabelLike(sourceText) || !isShortLabelLike(targetText)) return false;
  if (normalizedText(sourceText).toLocaleLowerCase('en-US') === normalizedText(targetText).toLocaleLowerCase('vi-VN')) {
    return isNonTranslatableProtectedOrSymbolCopy(sourceText, targetText);
  }
  return hasApprovedAuditVietnameseSignal(targetText) && targetEnglishRemainderIsAllowed(sourceText, targetText);
}

export function shouldDowngradeApprovedLanguageGuard(input: {
  flag: string;
  sourceText: string;
  targetText: string;
}): boolean {
  if (isNonTranslatableProtectedOrSymbolCopy(input.sourceText, input.targetText)) return true;
  if (isLikelyApprovedAuditProperNameCopy(input.sourceText, input.targetText)) return true;
  if (isTranslatedMakeCommandWithPreservedName(input.sourceText, input.targetText)) return true;
  if (shouldDowngradeLanguageGuardForShortLabel(input.sourceText, input.targetText)) return true;
  if (input.flag === 'source_copy') return false;
  return hasApprovedAuditVietnameseSignal(input.targetText) || targetEnglishRemainderIsAllowed(input.sourceText, input.targetText);
}

type GlossaryEntryFacts = {
  token: string;
  /** Plain words of a term that stays English in the target; null for a translated term. */
  preservedWords: string[] | null;
  /** Lower-case source spellings; null when lower-casing is not enough to rule the term out. */
  spellings: string[] | null;
};

// In this range two characters match under the "iu" flags exactly when their lower-case forms are equal. Outside it
// they may not ("\u017F" matches "s"), so such text goes to the real matcher.
const SIMPLE_CASE_TEXT = /^[\0-\u017E\u2000-\u206F]*$/;

// What the row check needs from a glossary entry alone. A scan passes the same entries for every row, and normalizing
// them again each time was a large part of its cost. Entries are read-only once loaded.
const glossaryEntryFacts = new WeakMap<ReviewGlossaryEntry, GlossaryEntryFacts>();

function getPlainWords(value: string): string[] {
  return stripVietnameseMarks(value).match(/[a-z0-9]+/g) ?? [];
}

function getGlossaryEntryFacts(entry: ReviewGlossaryEntry): GlossaryEntryFacts {
  let facts = glossaryEntryFacts.get(entry);
  if (!facts) {
    const preserved = normalizeComparableText(entry.englishTerm) === normalizeComparableText(entry.vietnameseTerm);
    const spellings = [decodeSimsText(entry.englishTerm), ...(entry.sourceVariants ?? [])]
      .map((term) => term.trim())
      .filter(Boolean);
    facts = {
      token: normalizeLatinToken(entry.englishTerm),
      preservedWords: preserved ? getPlainWords(stripProtectedSyntax(entry.englishTerm)) : null,
      spellings: spellings.every((term) => SIMPLE_CASE_TEXT.test(term)) ? spellings.map((term) => term.toLowerCase()) : null,
    };
    glossaryEntryFacts.set(entry, facts);
  }
  return facts;
}

function normalizeGlossaryTerm(value: string): string {
  return normalizedText(value).toLocaleLowerCase('vi-VN');
}

export function isApprovedQualityGlossaryEntryRelevantForSource(
  sourceText: string,
  entry: Pick<ReviewGlossaryEntry, 'englishTerm'>
): boolean {
  return isGlossaryTokenRelevantForSource(sourceText, normalizeLatinToken(entry.englishTerm));
}

function isGlossaryTokenRelevantForSource(sourceText: string, term: string): boolean {
  if (term === 'needs') {
    return /\bNeeds\b/.test(sourceText);
  }
  if (term === 'household' && /\bhousehold\s+(?:names?|pets?)\b/i.test(sourceText)) {
    return false;
  }
  return true;
}

function filterApprovedQualityGlossaryEntries(
  sourceText: string,
  glossaryEntries: ReviewGlossaryEntry[]
): ReviewGlossaryEntry[] {
  return glossaryEntries.filter((entry) => isGlossaryTokenRelevantForSource(sourceText, getGlossaryEntryFacts(entry).token));
}

/** Drops the entries whose spellings are nowhere in the source, before the slower whole-word matching. */
function getPossibleGlossaryEntries(sourceText: string, glossaryEntries: ReviewGlossaryEntry[]): ReviewGlossaryEntry[] {
  const source = decodeSimsText(sourceText);
  if (!SIMPLE_CASE_TEXT.test(source)) return glossaryEntries;
  const lowerSource = source.toLowerCase();
  return glossaryEntries.filter(
    (entry) => getGlossaryEntryFacts(entry).spellings?.some((term) => lowerSource.includes(term)) ?? true
  );
}

/**
 * The entries `inspectTranslationCandidate` can use: terms that stay English and share a word with the source. It
 * ignores the others, but only after normalizing each of them again for every row.
 */
function getPreservedGlossaryMatches(sourceText: string, glossaryEntries: ReviewGlossaryEntry[]): ReviewGlossaryEntry[] {
  const source = stripProtectedSyntax(sourceText);
  const simpleCase = SIMPLE_CASE_TEXT.test(source);
  // The inspection reads the source as is, without its literal "\n" line breaks and without "|suffix" parts; each
  // reading can split the words differently.
  const readings = [source, source.replace(/\\[nr]/g, ' '), source.replace(/\|[A-Za-z0-9_.-]+/g, ' ')];
  const sourceWords = new Set(getPlainWords(readings.join(' ')));
  return glossaryEntries.filter((entry) => {
    const words = getGlossaryEntryFacts(entry).preservedWords;
    return words !== null && (!simpleCase || words.length === 0 || words.some((word) => sourceWords.has(word)));
  });
}

function isSameAsSourceLockedTerm(entry: ReviewGlossaryEntry): boolean {
  return normalizeGlossaryTerm(entry.englishTerm) === normalizeGlossaryTerm(entry.vietnameseTerm);
}

function hasNormalizedToken(targetText: string, token: string): boolean {
  return getLatinWords(targetText).map(normalizeLatinToken).includes(token);
}

function isAcceptableSameAsSourceLockedTermVariant(entry: ReviewGlossaryEntry, targetText: string): boolean {
  const term = normalizeLatinToken(entry.englishTerm);
  const normalizedTarget = normalizeLatinToken(targetText);
  if (term === 'sims') return hasNormalizedToken(targetText, 'sim') || hasNormalizedToken(targetText, 'sims');
  if (term === 'simoleons') return hasNormalizedToken(targetText, 'simoleon') || hasNormalizedToken(targetText, 'simoleons');
  if (term === 'mtkomorebi') return hasNormalizedToken(targetText, 'komorebi');
  if (term === 'mothernature') return normalizedTarget.includes('methiennhien') || normalizedTarget.includes('mothernature');
  return false;
}

function findMatchingCandidateScore(row: ApprovedSweepRow): CandidateScore | null {
  const approvedText = normalizedText(row.vietnameseText);
  if (!approvedText) return null;
  return (row.candidateScores ?? []).find((score) => normalizedText(score.text) === approvedText) ?? null;
}

function addUnique<T>(items: T[], item: T): void {
  if (!items.includes(item)) items.push(item);
}

export function classifyApprovedQualityRow(input: {
  row: ApprovedSweepRow;
  glossaryEntries: ReviewGlossaryEntry[];
  freshness: EvaluationFreshnessContext | null;
}): ApprovedQualityFinding {
  const targetText = input.row.vietnameseText ?? '';
  const glossaryEntries = filterApprovedQualityGlossaryEntries(input.row.englishText, input.glossaryEntries);
  const glossaryMatches = getPreservedGlossaryMatches(input.row.englishText, glossaryEntries);
  const safety = inspectTranslationCandidate(input.row.englishText, targetText, { glossaryMatches });
  // Not the full review audit: the sweep never reads lint, and the format status above covers protected syntax.
  const { lockedMissing } = buildGlossaryAudit(
    input.row.englishText,
    targetText,
    getPossibleGlossaryEntries(input.row.englishText, glossaryEntries)
  );
  const severeReasons: ApprovedSweepReason[] = [];
  const warningReasons: ApprovedSweepReason[] = [];

  if (!targetText.trim()) addUnique(severeReasons, 'empty_approved_text');
  if (
    targetText.trim().length > 0 &&
    targetText.trim().length < 3 &&
    !isApprovedAuditLowInformationException(input.row.englishText, targetText)
  ) {
    addUnique(warningReasons, 'low_information_approved_text');
  }

  for (const flag of safety.riskFlags) {
    if (
      flag === 'source_copy' &&
      (isNonLanguageExactCopy(input.row.englishText, targetText) ||
        isInternalNameExactCopy(input.row.englishText, targetText) ||
        isLikelyApprovedAuditProperNameCopy(input.row.englishText, targetText) ||
        isProtectedOnlyExactCopy(input.row.englishText, targetText))
    ) {
      continue;
    }
    const downgradeLanguageGuard = shouldDowngradeApprovedLanguageGuard({
      flag,
      sourceText: input.row.englishText,
      targetText,
    });
    if (flag === 'source_copy') addUnique(downgradeLanguageGuard ? warningReasons : severeReasons, 'source_copy');
    if (flag === 'english_dominant') addUnique(downgradeLanguageGuard ? warningReasons : severeReasons, 'english_dominant');
    if (flag === 'mixed_language') addUnique(downgradeLanguageGuard ? warningReasons : severeReasons, 'mixed_language');
  }

  // formatStatus is the evaluator's stricter verdict: it also fails when only an English " - " is gone. No tag or variable
  // is wrong then, so a sentence passes here; in a label the dash can be structure, which is worth a look.
  if (safety.formatStatus === 'mismatch') {
    if (!compareProtectedSyntax(input.row.englishText, targetText).matches) addUnique(severeReasons, 'protected_syntax_mismatch');
    else if (isShortLabelLike(stripProtectedSyntax(input.row.englishText))) addUnique(warningReasons, 'protected_syntax_mismatch');
  }
  const lockedMissingSameAsSource = lockedMissing.filter(
    (entry) => isSameAsSourceLockedTerm(entry) && !isAcceptableSameAsSourceLockedTermVariant(entry, targetText)
  );
  const lockedMissingActionable = lockedMissing.filter((entry) => !isSameAsSourceLockedTerm(entry));
  if (lockedMissingActionable.length > 0) {
    addUnique(severeReasons, 'locked_glossary_missing');
  }
  if (lockedMissingSameAsSource.length > 0) {
    addUnique(warningReasons, 'locked_glossary_missing');
  }

  const matchingScore = findMatchingCandidateScore(input.row);
  const staleCandidateScore = Boolean(
    matchingScore &&
      isCandidateScoreStale(matchingScore, input.freshness, input.row.storedEnglishText ?? input.row.englishText)
  );
  if (!matchingScore) addUnique(warningReasons, 'missing_candidate_score');
  if (staleCandidateScore) addUnique(warningReasons, 'stale_candidate_score');

  const reasons = [...severeReasons, ...warningReasons];
  const severity: ApprovedSweepSeverity =
    severeReasons.length > 0 ? 'severe' : warningReasons.length > 0 ? 'warning' : 'pass';

  return {
    translationId: input.row.id,
    severity,
    reasons,
    severeReasons,
    warningReasons,
    sourcePreview: preview(input.row.englishText),
    approvedPreview: preview(targetText),
    languageStatus: safety.languageStatus,
    formatStatus: safety.formatStatus,
    riskFlags: safety.riskFlags,
    lockedMissing: lockedMissing.map((entry) => `${entry.englishTerm} -> ${entry.vietnameseTerm}`),
    autoApproveBlockedReason: safety.autoApproveBlockedReason,
    staleCandidateScore,
    needsRepair: severeReasons.length > 0,
  };
}

async function buildFreshnessContext(): Promise<EvaluationFreshnessContext | null> {
  try {
    const prompts = await getActivePrompts();
    return {
      evaluationVersion: EVALUATION_VERSION,
      promptHash: buildEvaluationPromptHash(prompts.evaluationPrompt),
      modelName: getConfiguredEvaluationChatModelName(),
    };
  } catch (error) {
    console.warn('[approved-quality-sweep] Failed to build prompt freshness context.', error);
    return null;
  }
}

export function approvedRowsQuery(afterId = 0) {
  return db
    .select({
      id: translations.id,
      projectId: translations.projectId,
      sourceScopeKey: translations.sourceScopeKey,
      dlcTag: translations.dlcTag,
      // Lint the text export checks against: english_text keeps the text from the last edit and goes stale.
      englishText: sql<string>`coalesce(${currentSourceTextAtReviewSql()}, '')`,
      storedEnglishText: translations.englishText,
      vietnameseText: translations.vietnameseText,
      candidateScores: translations.candidateScores,
    })
    .from(translations)
    .where(and(eq(translations.status, 'approved'), gt(translations.id, afterId)))
    .orderBy(asc(translations.id));
}

async function listApprovedRows(afterId: number, limit: number): Promise<ApprovedSweepRow[]> {
  const rows = await approvedRowsQuery(afterId).limit(limit);
  return rows.map((row) => ({
    ...row,
    candidateScores: (row.candidateScores as CandidateScore[] | null) ?? null,
  }));
}

async function loadGlossaryEntries(projectIds: Array<string | null>): Promise<Map<string, ReviewGlossaryEntry[]>> {
  const ids = [...new Set(projectIds.filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return new Map();

  const rows = await db
    .select({
      id: glossary.id,
      projectId: glossary.projectId,
      englishTerm: glossary.englishTerm,
      vietnameseTerm: glossary.vietnameseTerm,
      rulesContext: glossary.rulesContext,
      isLocked: glossary.isLocked,
      acceptVariants: glossary.acceptVariants,
      sourceVariants: glossary.sourceVariants,
      excludePattern: glossary.excludePattern,
      caseSensitive: glossary.caseSensitive,
      ambiguous: glossary.ambiguous,
    })
    .from(glossary)
    .where(and(inArray(glossary.projectId, ids), eq(glossary.status, 'accepted')));

  const byProject = new Map<string, ReviewGlossaryEntry[]>();
  for (const row of rows) {
    const entries = byProject.get(row.projectId) ?? [];
    entries.push({
      id: row.id,
      englishTerm: row.englishTerm,
      vietnameseTerm: row.vietnameseTerm,
      rulesContext: row.rulesContext,
      isLocked: row.isLocked,
      acceptVariants: row.acceptVariants,
      sourceVariants: row.sourceVariants,
      excludePattern: row.excludePattern,
      caseSensitive: row.caseSensitive,
      ambiguous: row.ambiguous,
    });
    byProject.set(row.projectId, entries);
  }
  return byProject;
}

function buildReasonCounts(findings: ApprovedQualityFinding[]): Array<{ reason: string; count: number }> {
  const counts = new Map<string, number>();
  for (const finding of findings) {
    for (const reason of finding.reasons) {
      counts.set(reason, (counts.get(reason) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([reason, count]) => ({ reason, count }))
    .sort((left, right) => right.count - left.count || left.reason.localeCompare(right.reason));
}

/**
 * At most `max` findings, still by row id, taken from each reason in turn: the first ones by id would nearly all have the
 * most common reason (on a whole game, "no score yet") and hide the rows of the rare ones.
 */
function shareFindings(findings: ApprovedQualityFinding[], max: number): ApprovedQualityFinding[] {
  if (findings.length <= max) return findings;
  const byReason = new Map<string, ApprovedQualityFinding[]>();
  for (const finding of findings) {
    for (const reason of finding.reasons.length ? finding.reasons : ['']) {
      const list = byReason.get(reason);
      if (list) list.push(finding);
      else byReason.set(reason, [finding]);
    }
  }
  const kept = new Set<ApprovedQualityFinding>();
  const queues = new Set([...byReason.values()].map((list) => list.values()));
  while (kept.size < max && queues.size > 0) {
    for (const queue of queues) {
      let next = queue.next();
      while (!next.done && kept.has(next.value)) next = queue.next();
      if (next.done) queues.delete(queue);
      else if (kept.size < max) kept.add(next.value);
    }
  }
  return findings.filter((finding) => kept.has(finding));
}

export async function buildApprovedQualityAudit(options: {
  limit?: number | null;
  includePasses?: boolean;
  maxFindings?: number;
  /** Stops the scan at the next slice or page; the promise rejects with the signal's reason. */
  signal?: AbortSignal;
} = {}): Promise<ApprovedQualityAuditResult> {
  loadLocalEnvFile();
  const limit = options.limit || Infinity;
  const freshness = await buildFreshnessContext();
  const glossaryByProject = new Map<string, ReviewGlossaryEntry[]>();
  const allFindings: ApprovedQualityFinding[] = [];
  let sliceStart = performance.now();
  let rows: ApprovedSweepRow[];
  let pageSize: number;
  do {
    options.signal?.throwIfAborted();
    pageSize = Math.min(AUDIT_PAGE_ROWS, limit - allFindings.length);
    rows = await listApprovedRows(allFindings.at(-1)?.translationId ?? 0, pageSize);
    const newProjectIds = rows.map((row) => row.projectId).filter((id) => id !== null && !glossaryByProject.has(id));
    const loaded = await loadGlossaryEntries(newProjectIds);
    for (const id of newProjectIds) if (id) glossaryByProject.set(id, loaded.get(id) ?? []);

    for (const row of rows) {
      if (performance.now() - sliceStart >= AUDIT_SLICE_MS) {
        await yieldToEventLoop();
        options.signal?.throwIfAborted();
        sliceStart = performance.now();
      }
      allFindings.push(classifyApprovedQualityRow({
        row,
        glossaryEntries: row.projectId ? glossaryByProject.get(row.projectId) ?? [] : [],
        freshness,
      }));
    }
  } while (rows.length === pageSize && allFindings.length < limit);
  const flagged = allFindings.filter((finding) => finding.severity !== 'pass');
  const returnedFindings = options.includePasses ? allFindings : flagged;
  const maxFindings = options.maxFindings ?? returnedFindings.length;

  return {
    auditedCount: allFindings.length,
    passedCount: allFindings.length - flagged.length,
    flaggedCount: flagged.length,
    severeCount: allFindings.filter((finding) => finding.severity === 'severe').length,
    warningCount: allFindings.filter((finding) => finding.severity === 'warning').length,
    topReasons: buildReasonCounts(flagged),
    findings: shareFindings(returnedFindings, maxFindings),
    generatedAt: new Date().toISOString(),
  };
}
