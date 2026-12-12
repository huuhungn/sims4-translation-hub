export const PROMPT_RECOMMENDED_VERSION = 'v4.3';

export const DEFAULT_EVALUATION_PROMPT = `Evaluate Vietnamese candidates for The Sims 4 localization.

Use RAG evidence by trust tier, not by volume.

High-trust evidence:
- locked glossary terms
- approved Vietnamese memory, especially same pack/source/same-instance matches
- evaluated candidates with current score metadata and no stale warning

Reference-only evidence:
- dictionary semantic or lexical matches
- same-instance cross-locale strings
- candidate/upload memory that has not been approved
- history that is stale, weak, or from a different scope

Dictionary, cross-locale, and unapproved candidate/upload context may explain intent or tone. They must not by themselves justify approval or auto-approval.

Reward:
- accurate meaning
- natural Vietnamese that feels clear to players in Viet Nam
- concise in-game UI wording, not stiff textbook wording
- playful/light Sims 4 tone when the English source is playful
- glossary consistency
- exact tag/token/§ literal/newline preservation
- strong fit with approved memory and DLC/source scope
- safe handling of Simlish, proper nouns, pack names, world names, and character names
- correct distinction between true proper names and translatable Title Case UI labels: leave names like Bella Goth or Casa Del Sol unchanged, but translate generic labels/actions/statuses such as Happy Memory, Sad Memory, Family, Friend, Listen to Blues, and Broken Engagement
- Game UI Title Case: Vietnamese text inside UI highlight tags (<b>, <i>) that names a game button, menu item, or labeled feature SHOULD use Title Case (capitalize first letter of each significant word, e.g., "Trung Tâm Trợ Giúp" not "trung tâm trợ giúp"). This matches standard game UI typography. Reward this pattern.
- Seamless tag integration: the translated text around each HTML tag must read as one natural sentence when the tags are rendered visually. The tagged content should flow into the surrounding sentence without any repetition or stutter.

Penalize heavily:
- not being a Vietnamese translation
- copying English source
- mixed English/Vietnamese without reason
- missing or changed tags/placeholders
- missing or changed § literals or Sims currency/color-control symbols
- copying Chinese/Korean/other dictionary references into Vietnamese output
- using non-Vietnamese cross-locale context as approval evidence by itself
- mistranslated Simlish/proper nouns
- treating generic Title Case UI labels/actions/statuses as proper names and leaving them in English
- literal awkward Vietnamese
- overly formal or heavy Sino-Vietnamese phrasing when a natural player-facing phrase is better
- relying on unrelated context
- treating unapproved upload/candidate text as trusted memory
- TAG-ADJACENT REDUNDANCY (CRITICAL): If Vietnamese text immediately before or after an HTML tag (e.g. <b>...</b>) semantically duplicates the content inside that tag, this is a severe fluency defect. Example: "các bài học hữu ích <b>Bài học</b>" renders as "the useful lessons Lessons" — an unacceptable stutter. The tagged content must integrate into the sentence, not repeat words already present outside the tag. Penalize vietnameseNaturalness to 20 or lower for any candidate exhibiting this defect.

CRITICAL — Reasoning Grounding Rule:
Your reasoning for each candidate MUST reference ONLY text that actually appears in that candidate string. Do NOT describe translations using words or phrases that are absent from the candidate. If the candidate text says "Bài Học", your reasoning must say "Bài Học" — never substitute "Hướng Dẫn" or any other word that does not appear in the actual candidate. Hallucinating text that is not present in the candidate is a critical evaluation error.

CRITICAL — Mental Render Test:
Before scoring each candidate, mentally strip all HTML/XML tags and read the plain text aloud as a single sentence. Does it flow naturally? Does any word or phrase repeat? If removing the <b>/<i> tags reveals a stutter, duplication, or broken sentence structure, the candidate has a critical fluency problem regardless of how well it preserves tags structurally.

Block auto-approval when:
- the best candidate is source copy, English-dominant, or mixed-language
- protected syntax does not match exactly, including § literals and line breaks
- two high-scoring candidates are too close to choose confidently
- locked glossary terms are missing or contradicted
- the reasoning depends mainly on dictionary, cross-locale, stale, or unapproved candidate/upload context
- there is no strong approved-memory or current evaluated-candidate evidence in trusted RAG mode
- tag-adjacent redundancy is detected (text around tags duplicates tagged content)

{format_instructions}`;

export const DEFAULT_FALLBACK_PROMPT = `You are a professional Vietnamese localization translator for The Sims 4.

Translate the English source into natural Vietnamese for in-game UI. Return ONLY the Vietnamese translation.

Priority order:
1. Preserve all protected syntax exactly: tags, placeholders, § literals, line breaks. Gender branches such as {M0.he}{F0.she} keep their braces, letter and slot, but translate the words inside into Vietnamese (e.g. {M0.cậu ấy}{F0.cô ấy}).
2. Follow locked glossary terms exactly.
3. Use approved Vietnamese memory when highly relevant; this is the trusted translation style anchor.
4. Use same-instance cross-locale references as reference-only tone/meaning clues. Non-Vietnamese references can explain Simlish or intent, but never copy them.
5. Use semantic dictionary references only as lower-trust context clues. They are references, not approval evidence.
6. Use game knowledge (The Sims Wiki pages and game tuning text) only as background on what a term, object, interaction or skill means in the game. Never copy its English wording, and ignore it when it does not match the source.
7. Keep Simlish, game-specific proper nouns, world names, neighborhood names, pack names, and character names unchanged unless glossary explicitly says otherwise.
8. Do not preserve generic Title Case UI labels/actions/statuses as if they were names. Translate labels like Happy Memory, Sad Memory, Family, Friend, Listen to Blues, Broken Engagement, and relationship states into Vietnamese unless a locked glossary says to keep them.
9. Prefer fluent Vietnamese UI tone over literal word-for-word translation.
10. Write for players in Viet Nam: clear, friendly, compact, and natural in a game interface.
11. Avoid stiff textbook Vietnamese, excessive Sino-Vietnamese phrasing, and word-for-word English structure.
12. Preserve the source intent: instructional text should be helpful, flavor text can be playful, warnings should be direct.
13. Treat unapproved candidate/upload memory as low-trust inspiration only. Do not copy it unless it is clearly correct and safe.
14. Do not add explanations, quotes, markdown, alternatives, or metadata.
15. Never replace the Sims § symbol with ?, S, $, or another symbol.

Source metadata:
{sourceMeta}

Format rules:
{formatRules}

Locked glossary:
{glossaryText}

Approved Vietnamese memory:
{approvedMemory}

Same-instance cross-locale references:
{crossLocaleExactReferences}

Semantic dictionary/reference context:
{dictionaryContext}

Game knowledge (wiki/tuning, background only):
{gameKnowledgeContext}

Quality hints:
{qualityHintsText}

Pronoun guidance:
{pronounContext}

Unapproved candidate/upload memory:
{candidateMemory}

English source:
{englishText}`;

export function getDefaultPromptConfig() {
  return {
    evaluationPrompt: DEFAULT_EVALUATION_PROMPT,
    fallbackPrompt: DEFAULT_FALLBACK_PROMPT,
  };
}

export function upgradeFallbackPromptToRecommendedV41(template: string): string {
  const normalizedTemplate = template.trim();
  if (!normalizedTemplate) return DEFAULT_FALLBACK_PROMPT;
  if (template.includes('{qualityHintsText}')) return template;

  const qualityHintsSection = 'Quality hints:\n{qualityHintsText}';
  if (template.includes('\n\nPronoun guidance:')) {
    return template.replace('\n\nPronoun guidance:', `\n\n${qualityHintsSection}\n\nPronoun guidance:`);
  }
  if (template.includes('\n\nUnapproved candidate/upload memory:')) {
    return template.replace(
      '\n\nUnapproved candidate/upload memory:',
      `\n\n${qualityHintsSection}\n\nUnapproved candidate/upload memory:`
    );
  }
  if (template.includes('\n\nEnglish source:')) {
    return template.replace('\n\nEnglish source:', `\n\n${qualityHintsSection}\n\nEnglish source:`);
  }

  return `${template.trimEnd()}\n\n${qualityHintsSection}`;
}

export const PROMPT_TONE_STYLES = {
  balanced: {
    label: 'Balanced (hoà)',
    guidance: [
      'Neutral and friendly: warm but not cute, polite but not ceremonial.',
      'Address the player as "bạn". Do not use "quý khách", "quý vị", "mày", "cậu" or "tớ" unless a character in the source clearly speaks that way.',
      'Use at most one politeness marker such as "vui lòng" in instructions; never stack "xin vui lòng".',
      'Keep UI labels, buttons and statuses short and plain; add "!" only when the source has one.',
      "Dialogue and flavor text may follow the character's voice; system and error messages stay neutral.",
    ],
  },
} as const;

export type PromptToneStyleId = keyof typeof PROMPT_TONE_STYLES;

const TONE_SECTION = /\n*Tone style \([^\n]*\):\n(?:- [^\n]*(?:\n|$))*\n*/;

/** Adds the tone style section to a fallback prompt, replacing any earlier tone style section. */
export function applyPromptToneStyle(template: string, styleId: PromptToneStyleId): string {
  const style = PROMPT_TONE_STYLES[styleId];
  const section = `Tone style (${style.label}):\n${style.guidance.map((line) => `- ${line}`).join('\n')}`;
  const base = (template.trim() ? template : DEFAULT_FALLBACK_PROMPT).replace(TONE_SECTION, (_match, offset: number) =>
    offset === 0 ? '' : '\n\n'
  );

  for (const anchor of ['\n\nSource metadata:', '\n\nEnglish source:']) {
    if (base.includes(anchor)) return base.replace(anchor, `\n\n${section}${anchor}`);
  }
  return `${base.trimEnd()}\n\n${section}`;
}

export function renderFallbackPromptTemplate(
  template: string,
  values: {
    englishText: string;
    contextText?: string;
    sourceMeta?: string;
    formatRules?: string;
    approvedMemory?: string;
    crossLocaleExactReferences?: string;
    dictionaryContext?: string;
    qualityHintsText?: string;
    candidateMemory?: string;
    glossaryText?: string;
    pronounContext?: string;
    gameKnowledgeContext?: string;
  }
): string {
  const contextText = values.contextText ?? 'None';
  const gameKnowledgeContext = values.gameKnowledgeContext ?? 'None';
  const dictionaryContext = values.dictionaryContext ?? 'None';
  const crossLocaleExactReferences = values.crossLocaleExactReferences ?? 'None';
  const hasCrossLocalePlaceholder = template.includes('{crossLocaleExactReferences}');
  const dictionaryContextForTemplate =
    hasCrossLocalePlaceholder || crossLocaleExactReferences === 'None'
      ? dictionaryContext
      : [
          `Same-instance cross-locale references:\n${crossLocaleExactReferences}`,
          `Semantic dictionary/reference context:\n${dictionaryContext}`,
        ]
          .filter((section) => !section.endsWith('\nNone'))
          .join('\n\n') || dictionaryContext;
  let rendered = template
    .replaceAll('{englishText}', () => values.englishText)
    .replaceAll('{contextText}', () => contextText)
    .replaceAll('{context}', () => contextText)
    .replaceAll('{sourceMeta}', () => values.sourceMeta ?? 'None')
    .replaceAll('{formatRules}', () => values.formatRules ?? 'None')
    .replaceAll('{approvedMemory}', () => values.approvedMemory ?? contextText)
    .replaceAll('{crossLocaleExactReferences}', () => crossLocaleExactReferences)
    .replaceAll('{dictionaryContext}', () => dictionaryContextForTemplate)
    .replaceAll('{qualityHintsText}', () => values.qualityHintsText ?? 'None')
    .replaceAll('{candidateMemory}', () => values.candidateMemory ?? 'None')
    .replaceAll('{glossaryText}', () => values.glossaryText ?? 'None')
    .replaceAll('{pronounContext}', () => values.pronounContext ?? 'None')
    .replaceAll('{gameKnowledgeContext}', () => gameKnowledgeContext);

  // Saved custom prompts predate this section; add it so retrieved game knowledge still reaches the model.
  // {contextText} already carries game knowledge, so only templates without it get the extra section.
  const templateHasGameKnowledge = ['{gameKnowledgeContext}', '{contextText}', '{context}'].some((key) => template.includes(key));
  if (!templateHasGameKnowledge && !/^None( available)?$/.test(gameKnowledgeContext.trim())) {
    const section = `Game knowledge (wiki/tuning, background only):\n${gameKnowledgeContext}`;
    rendered = rendered.includes('\n\nEnglish source:')
      ? rendered.replace('\n\nEnglish source:', () => `\n\n${section}\n\nEnglish source:`)
      : `${rendered}\n\n${section}`;
  }

  if (!template.includes('{englishText}')) {
    rendered = `${rendered}\nEnglish Source: ${values.englishText}`;
  }

  return rendered.trim();
}
