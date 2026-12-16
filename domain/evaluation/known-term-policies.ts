import { decodeSimsText } from '../text/textUtils';
import type { CandidateEvaluationRubric, EvaluationRiskFlag } from '@/types';

const VIETNAMESE_COMMON_WORDS = new Set([
  'ban',
  'co',
  'xem',
  'lai',
  'thong',
  'tin',
  'va',
  'cac',
  'bai',
  'hoc',
  'huu',
  'ich',
  'bat',
  'cu',
  'luc',
  'nao',
  'tu',
  'nut',
  'trung',
  'tam',
  'tro',
  'giup',
  'khong',
  'duoc',
  'hay',
  'cho',
  'nguoi',
  'dich',
  'viet',
  'hoa',
]);

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function normalizeComparableText(value: string): string {
  return decodeSimsText(value)
    .replace(/\\r\\n|\\n|\\r|\r\n|\n|\r/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function stripVietnameseMarks(value: string): string {
  return decodeSimsText(value)
    .replace(/[\u0110\u0111]/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function normalizeKnownTermText(value: string): string {
  return stripVietnameseMarks(value)
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getLetterWords(value: string): string[] {
  return decodeSimsText(value)
    .replace(/\\r\\n|\\n|\\r|\r\n|\n|\r/g, ' ')
    .match(/\p{L}[\p{L}\p{M}'’.-]*/gu) ?? [];
}

function isWordInitialUppercase(word: string): boolean {
  const firstLetter = word.match(/\p{L}/u)?.[0] ?? '';
  if (!firstLetter) return false;
  return firstLetter === firstLetter.toLocaleUpperCase('vi-VN');
}

function isTitleCaseLikeText(value: string): boolean {
  const words = getLetterWords(value).filter((word) => normalizeKnownTermText(word).length > 0);
  if (words.length === 0) return false;
  return words.every(isWordInitialUppercase);
}

function extractStructuralSeparators(value: string): string[] {
  return (decodeSimsText(value).match(/\s[-–—]\s/g) ?? []).map(() => ' - ');
}

function structuralSeparatorsMatch(sourceText: string, candidateText: string): boolean {
  const sourceSeparators = extractStructuralSeparators(sourceText);
  if (sourceSeparators.length === 0) return true;
  const candidateSeparators = extractStructuralSeparators(candidateText);
  return (
    sourceSeparators.length === candidateSeparators.length &&
    sourceSeparators.every((separator, index) => separator === candidateSeparators[index])
  );
}

type KnownTermTranslationAdjustment = {
  minScorePercent?: number;
  maxScorePercent?: number;
  riskFlag?: EvaluationRiskFlag;
  reasoning: string;
};

type KnownTermTranslationPolicy = {
  source: string;
  preferred: Set<string>;
  acceptable?: Set<string>;
  rejectedLiteral?: Set<string>;
  preferredMinScorePercent: number;
  preferredNonTitleCaseMinScorePercent?: number;
  preferredNonTitleCaseMaxScorePercent?: number;
  acceptableMinScorePercent?: number;
  acceptableMaxScorePercent?: number;
  rejectedMaxScorePercent?: number;
  preferTitleCaseWhenSourceTitleCase?: boolean;
  preferredReasoning: string;
  preferredNonTitleCaseReasoning?: string;
  acceptableReasoning?: string;
  rejectedReasoning?: string;
};

const KNOWN_TERM_TRANSLATION_POLICIES: KnownTermTranslationPolicy[] = [
  {
    source: 'hot sauce',
    preferred: new Set(['tuong ot']),
    acceptable: new Set(['nuoc sot cay']),
    rejectedLiteral: new Set(['sot nong']),
    preferredMinScorePercent: 98,
    preferredNonTitleCaseMinScorePercent: 94,
    preferredNonTitleCaseMaxScorePercent: 94,
    acceptableMinScorePercent: 90,
    rejectedMaxScorePercent: 35,
    preferTitleCaseWhenSourceTitleCase: true,
    preferredReasoning:
      'Terminology preference: "Hot Sauce" is a chili sauce condiment in Vietnamese, so "Tương Ớt" is the most natural title-case UI translation.',
    preferredNonTitleCaseReasoning:
      'Terminology note: "Tương ớt" has the right condiment meaning, but the English source is Title Case, so "Tương Ớt" better preserves the UI-label style.',
    acceptableReasoning:
      'Terminology note: "Nước sốt cay" captures the condiment meaning, but it is wordier than the preferred "Tương Ớt".',
    rejectedReasoning:
      'Terminology error: "Sốt nóng" reads as temperature-hot sauce, not the Vietnamese condiment meaning of "Hot Sauce".',
  },
  {
    source: 'invalid diagonal intersection',
    preferred: new Set(['giao diem duong cheo khong hop le']),
    acceptable: new Set(['giao diem cheo khong hop le', 'giao lo duong cheo khong hop le']),
    preferredMinScorePercent: 98,
    preferredNonTitleCaseMinScorePercent: 94,
    preferredNonTitleCaseMaxScorePercent: 94,
    acceptableMaxScorePercent: 88,
    preferTitleCaseWhenSourceTitleCase: true,
    preferredReasoning:
      'Terminology preference: "Invalid Diagonal Intersection." is a title-case technical UI label, so "Giao Điểm Đường Chéo Không Hợp Lệ." best preserves meaning and source style.',
    preferredNonTitleCaseReasoning:
      'Terminology note: this candidate has the right meaning, but the English source is Title Case, so title-casing the Vietnamese label is preferred.',
    acceptableReasoning:
      'Terminology note: this candidate is understandable, but it is less precise than "Giao Điểm Đường Chéo Không Hợp Lệ." for a diagonal-intersection UI label.',
  },
  {
    source: 'roof flat round',
    preferred: new Set(['mai nha phang tron']),
    preferredMinScorePercent: 98,
    preferredNonTitleCaseMinScorePercent: 94,
    preferredNonTitleCaseMaxScorePercent: 94,
    preferTitleCaseWhenSourceTitleCase: true,
    preferredReasoning:
      'Terminology preference: "Roof - Flat Round" is a structured object label, so "Mái Nhà - Phẳng Tròn" best preserves the source meaning, separator, and title-case style.',
    preferredNonTitleCaseReasoning:
      'Terminology note: this candidate has the right meaning, but the English source is Title Case, so "Mái Nhà - Phẳng Tròn" better preserves the UI-label style.',
  },
  {
    source: 'coat markings',
    preferred: new Set(['hoa van bo long', 'hoa van long']),
    acceptable: new Set(['dau bo long', 'dau long']),
    rejectedLiteral: new Set(['dau ao']),
    preferredMinScorePercent: 98,
    preferredNonTitleCaseMinScorePercent: 94,
    preferredNonTitleCaseMaxScorePercent: 94,
    acceptableMinScorePercent: 88,
    acceptableMaxScorePercent: 90,
    rejectedMaxScorePercent: 35,
    preferTitleCaseWhenSourceTitleCase: true,
    preferredReasoning:
      'Terminology preference: "Coat Markings" is a pet/CAS fur-marking label, so "Hoa Văn Bộ Lông" preserves the animal coat meaning.',
    preferredNonTitleCaseReasoning:
      'Terminology note: this candidate has the right pet/CAS fur-marking meaning, but the English source is Title Case, so title-casing the Vietnamese UI label is preferred.',
    acceptableReasoning:
      'Terminology note: this candidate keeps the animal coat/fur meaning, but "Hoa Văn Bộ Lông" is clearer for a pet/CAS markings label.',
    rejectedReasoning:
      'Terminology error: "Dấu Áo" reads as marks on clothing and loses the pet/CAS fur-marking meaning of "Coat Markings".',
  },
  {
    source: 'practical magic',
    preferred: new Set(['ma thuat thuc dung']),
    acceptable: new Set(['ma thuat huu ich']),
    preferredMinScorePercent: 98,
    preferredNonTitleCaseMinScorePercent: 94,
    preferredNonTitleCaseMaxScorePercent: 94,
    acceptableMinScorePercent: 84,
    acceptableMaxScorePercent: 88,
    preferTitleCaseWhenSourceTitleCase: true,
    preferredReasoning:
      'Terminology preference: "Practical Magic" is a Realm of Magic school label, so "Ma Thuat Thuc Dung" preserves the gameplay category.',
    acceptableReasoning:
      'Terminology note: "Ma Thuat Huu Ich" is understandable, but "Ma Thuat Thuc Dung" better matches the Practical school label.',
  },
  {
    source: 'mischief magic',
    preferred: new Set(['ma thuat tinh quai']),
    acceptable: new Set(['ma thuat tinh nghich', 'ma thuat nghich ngom']),
    rejectedLiteral: new Set(['ma thuat tan ac']),
    preferredMinScorePercent: 98,
    preferredNonTitleCaseMinScorePercent: 94,
    preferredNonTitleCaseMaxScorePercent: 94,
    acceptableMinScorePercent: 88,
    acceptableMaxScorePercent: 90,
    rejectedMaxScorePercent: 35,
    preferTitleCaseWhenSourceTitleCase: true,
    preferredReasoning:
      'Terminology preference: "Mischief Magic" is a playful Realm of Magic school label, so "Ma Thuat Tinh Quai" is preferred.',
    acceptableReasoning:
      'Terminology note: this candidate keeps the playful mischief meaning, but "Ma Thuat Tinh Quai" is the preferred concise UI label.',
    rejectedReasoning:
      'Terminology error: "Ma Thuat Tan Ac" shifts Mischief Magic into evil/violent meaning instead of playful magical pranks.',
  },
  {
    source: 'untamed magic',
    preferred: new Set(['ma thuat hoang da', 'ma thuat bat kham']),
    rejectedLiteral: new Set(['ma thuat bi an']),
    preferredMinScorePercent: 98,
    preferredNonTitleCaseMinScorePercent: 94,
    preferredNonTitleCaseMaxScorePercent: 94,
    rejectedMaxScorePercent: 35,
    preferTitleCaseWhenSourceTitleCase: true,
    preferredReasoning:
      'Terminology preference: "Untamed Magic" is the uncontrolled Realm of Magic school label, so "Ma Thuat Hoang Da" or "Ma Thuat Bat Kham" preserves the meaning.',
    rejectedReasoning:
      'Terminology error: "Ma Thuat Bi An" means mysterious magic and loses the untamed/uncontrolled school meaning.',
  },
  {
    source: 'sugar skulls',
    preferred: new Set(['dau lau duong']),
    acceptable: new Set(['dau lau duong ngot', 'so duong']),
    rejectedLiteral: new Set(['keo so duong', 'hop so duong']),
    preferredMinScorePercent: 98,
    preferredNonTitleCaseMinScorePercent: 94,
    preferredNonTitleCaseMaxScorePercent: 94,
    acceptableMinScorePercent: 82,
    acceptableMaxScorePercent: 88,
    rejectedMaxScorePercent: 55,
    preferTitleCaseWhenSourceTitleCase: true,
    preferredReasoning:
      'Terminology preference: "Sugar Skulls" in the Day of the Dead event should use "Dau Lau Duong", matching existing collection/reference wording.',
    acceptableReasoning:
      'Terminology note: this candidate keeps the sugar-skull meaning, but "Dau Lau Duong" is the cleaner Sims UI label.',
    rejectedReasoning:
      'Terminology error: this wording adds a candy/box meaning and is less accurate than the established Day of the Dead item label "Dau Lau Duong".',
  },
  {
    source: 'plantsim challenge',
    preferred: new Set(['thu thach sim thuc vat']),
    acceptable: new Set(['thu thach sim cay', 'thu thach sim nguoi cay', 'thu thach plantsim']),
    preferredMinScorePercent: 98,
    preferredNonTitleCaseMinScorePercent: 94,
    preferredNonTitleCaseMaxScorePercent: 94,
    acceptableMinScorePercent: 78,
    acceptableMaxScorePercent: 84,
    preferTitleCaseWhenSourceTitleCase: true,
    preferredReasoning:
      'Terminology preference: "PlantSim Challenge" should follow approved memory as "Thu Thach Sim Thuc Vat".',
    acceptableReasoning:
      'Terminology note: this candidate is understandable, but approved memory uses "Thu Thach Sim Thuc Vat" for the PlantSim event.',
  },
  {
    source: 'magic beans',
    preferred: new Set(['dau than']),
    acceptable: new Set(['dau ma thuat', 'hat dau than', 'hat dau ma thuat']),
    preferredMinScorePercent: 98,
    preferredNonTitleCaseMinScorePercent: 94,
    preferredNonTitleCaseMaxScorePercent: 94,
    acceptableMinScorePercent: 78,
    acceptableMaxScorePercent: 84,
    preferTitleCaseWhenSourceTitleCase: true,
    preferredReasoning:
      'Terminology preference: PlantSim Challenge "Magic Beans" should use the established Sims UI label "Dau Than".',
    acceptableReasoning:
      'Terminology note: this candidate keeps the item meaning, but approved memory uses the shorter event label "Dau Than".',
  },
];

function getPlantSimTerminologyAdjustment(
  englishText: string,
  vietnameseText: string
): KnownTermTranslationAdjustment | null {
  const source = normalizeKnownTermText(englishText);
  const candidate = normalizeKnownTermText(vietnameseText);
  if (!source || !candidate) return null;

  const mentionsPlantSim =
    /\bplantsims?\b/.test(source) ||
    source.includes('plantsim challenge') ||
    source.includes('magic plantsim stump');
  const mentionsPlantSimChallenge = source.includes('plantsim challenge');
  const mentionsMagicBeans = source.includes('magic beans');
  const mentionsMagicPlantSimStump = source.includes('magic plantsim stump');

  if (!mentionsPlantSim && !mentionsMagicBeans && !mentionsMagicPlantSimStump) {
    return null;
  }

  const missing: string[] = [];
  if (mentionsPlantSim && !candidate.includes('sim thuc vat')) {
    missing.push('Sim Thuc Vat');
  }
  if (mentionsPlantSimChallenge && !candidate.includes('thu thach sim thuc vat')) {
    missing.push('Thu Thach Sim Thuc Vat');
  }
  if (mentionsMagicBeans && !candidate.includes('dau than')) {
    missing.push('Dau Than');
  }
  if (mentionsMagicPlantSimStump && !candidate.includes('goc cay sim thuc vat than bi')) {
    missing.push('Goc Cay Sim Thuc Vat Than Bi');
  }

  if (missing.length === 0) {
    return {
      minScorePercent: isTitleCaseLikeText(englishText) && !isTitleCaseLikeText(vietnameseText) ? 94 : 98,
      reasoning:
        'Terminology preference: PlantSim event wording follows approved memory with "Sim Thuc Vat", "Dau Than", and "Goc Cay Sim Thuc Vat Than Bi".',
    };
  }

  return {
    maxScorePercent: 84,
    reasoning: `Terminology note: PlantSim event wording should follow approved memory; missing preferred term(s): ${missing.join(', ')}.`,
  };
}

function getDecorTerminologyAdjustment(
  englishText: string,
  vietnameseText: string
): KnownTermTranslationAdjustment | null {
  const source = normalizeKnownTermText(englishText);
  const candidate = normalizeKnownTermText(vietnameseText);
  if (!source || !candidate) return null;

  const issues: string[] = [];
  const mentionsCountryInspiredDecor =
    source.includes('country inspired') &&
    (source.includes('decor') || source.includes('home') || source.includes('rug') || source.includes('rugs'));
  const usesCountryAsNation = candidate.includes('cam hung tu dat nuoc') || candidate.includes('lay cam hung tu dat nuoc');
  if (mentionsCountryInspiredDecor && usesCountryAsNation) {
    issues.push(
      '"country-inspired" decor should read as rustic/countryside style, not a nation/country literal.'
    );
  }

  const mentionsSucculents = /\bsucculents?\b/.test(source);
  const hasSucculentPlantNoun =
    candidate.includes('cay mong nuoc') ||
    candidate.includes('sen da') ||
    candidate.includes('xuong rong') ||
    candidate.includes('cay xuong rong');
  const usesSucculentAsAdjective =
    candidate.includes('mong nuoc song dong') || (candidate.includes('mong nuoc') && !hasSucculentPlantNoun);
  if (mentionsSucculents && usesSucculentAsAdjective) {
    issues.push(
      '"succulents" should be localized as succulent plants, such as "cay mong nuoc" or "sen da", not the adjective "mong nuoc".'
    );
  }

  if (issues.length === 0) return null;

  return {
    maxScorePercent: 35,
    riskFlag: 'literal_mistranslation',
    reasoning: `Terminology error: ${issues.join(' ')}`,
  };
}

function withTitleCasePolicyAdjustment(
  policy: KnownTermTranslationPolicy,
  englishText: string,
  vietnameseText: string,
  base: KnownTermTranslationAdjustment,
  category: 'preferred' | 'acceptable'
): KnownTermTranslationAdjustment {
  if (!policy.preferTitleCaseWhenSourceTitleCase || !isTitleCaseLikeText(englishText)) {
    return base;
  }

  if (isTitleCaseLikeText(vietnameseText)) {
    return {
      ...base,
      reasoning: `${base.reasoning} Title Case aligns with the English source style.`,
    };
  }

  if (category === 'preferred') {
    return {
      ...base,
      minScorePercent: policy.preferredNonTitleCaseMinScorePercent ?? base.minScorePercent,
      maxScorePercent: policy.preferredNonTitleCaseMaxScorePercent ?? base.maxScorePercent,
      reasoning: policy.preferredNonTitleCaseReasoning ?? base.reasoning,
    };
  }

  return {
    ...base,
    reasoning: `${base.reasoning} Title Case would better preserve the English source style.`,
  };
}

function getKnownTermTranslationAdjustment(
  englishText: string,
  vietnameseText: string
): KnownTermTranslationAdjustment | null {
  const source = normalizeKnownTermText(englishText);
  const candidate = normalizeKnownTermText(vietnameseText);
  const policy = KNOWN_TERM_TRANSLATION_POLICIES.find((item) => item.source === source);
  if (!policy || !candidate) return null;

  if (policy.preferred.has(candidate)) {
    return withTitleCasePolicyAdjustment(policy, englishText, vietnameseText, {
      minScorePercent: policy.preferredMinScorePercent,
      reasoning: policy.preferredReasoning,
    }, 'preferred');
  }
  if (policy.acceptable?.has(candidate)) {
    return withTitleCasePolicyAdjustment(policy, englishText, vietnameseText, {
      minScorePercent: policy.acceptableMinScorePercent,
      maxScorePercent: policy.acceptableMaxScorePercent,
      reasoning: policy.acceptableReasoning ?? 'Terminology note: this candidate is acceptable but not preferred.',
    }, 'acceptable');
  }
  if (policy.rejectedLiteral?.has(candidate)) {
    return {
      maxScorePercent: policy.rejectedMaxScorePercent,
      riskFlag: 'literal_mistranslation',
      reasoning: policy.rejectedReasoning ?? 'Terminology error: literal translation changes the intended meaning.',
    };
  }

  return null;
}

function getCommonVietnameseQualityAdjustment(
  vietnameseText: string
): KnownTermTranslationAdjustment | null {
  const candidate = normalizeKnownTermText(vietnameseText);
  if (!candidate) return null;

  if (/\bnhap nhau\b/.test(candidate)) {
    return {
      maxScorePercent: 35,
      riskFlag: 'literal_mistranslation',
      reasoning:
        'Vietnamese typo/terminology error: "nhập nhẩu" is not a valid localization form; use "nhập khẩu" only for imported goods, or "ngoại lai"/"kỳ lạ" for "Exotic" depending on context.',
    };
  }

  return null;
}

function getDeterministicTranslationAdjustment(
  englishText: string,
  vietnameseText: string
): KnownTermTranslationAdjustment | null {
  const commonQualityAdjustment = getCommonVietnameseQualityAdjustment(vietnameseText);
  if (commonQualityAdjustment?.riskFlag) return commonQualityAdjustment;

  const plantSimAdjustment = getPlantSimTerminologyAdjustment(englishText, vietnameseText);
  if (plantSimAdjustment) return plantSimAdjustment;

  const decorAdjustment = getDecorTerminologyAdjustment(englishText, vietnameseText);
  if (decorAdjustment) return decorAdjustment;

  return getKnownTermTranslationAdjustment(englishText, vietnameseText);
}

function applyRubricFloor(
  rubric: CandidateEvaluationRubric,
  minScorePercent: number
): CandidateEvaluationRubric {
  const floor = clampPercent(minScorePercent);
  return {
    meaningAccuracy: Math.max(rubric.meaningAccuracy, floor),
    vietnameseNaturalness: Math.max(rubric.vietnameseNaturalness, floor),
    terminologyConsistency: Math.max(rubric.terminologyConsistency, floor),
    simsTone: Math.max(rubric.simsTone, floor),
    formatIntegrity: rubric.formatIntegrity,
    contextFit: Math.max(rubric.contextFit, floor),
  };
}

function composeKnownTermReasoning(
  reasoning: string,
  adjustment: KnownTermTranslationAdjustment | null
): string {
  if (!adjustment) return reasoning;
  return `${adjustment.reasoning} ${reasoning}`.trim();
}

export {
  applyRubricFloor,
  clampPercent,
  composeKnownTermReasoning,
  getDeterministicTranslationAdjustment,
  getLetterWords,
  isWordInitialUppercase,
  normalizeComparableText,
  normalizeKnownTermText,
  stripVietnameseMarks,
  structuralSeparatorsMatch,
  VIETNAMESE_COMMON_WORDS,
};
