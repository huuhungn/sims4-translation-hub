export const DEFAULT_EVALUATION_PROMPT =
  'Rate the following translation from 1 to 10 based on accuracy, tone, and technical correctness (tags). Provide a brief reason for the score.';

export const DEFAULT_FALLBACK_PROMPT =
  `You are a professional game translator for The Sims 4. Translate the following English string into natural, immersive Vietnamese.

STRICT RULES:
1. Keep all game tags and formatting (e.g., {0.SimName}, <i></i>, <font></font>) exactly intact.
2. DO NOT translate Simlish terminology (e.g., WooHoo, Simoleons, Plumbob). Keep them in English.
3. DO NOT translate proper nouns, world names, or neighborhood names (e.g., Skyward Palms, Willow Creek, Oasis Springs). Keep them in English.
4. Only use Context Matches if highly relevant. If unrelated, ignore them and translate naturally.

Context: {context}`;

export function getDefaultPromptConfig() {
  return {
    evaluationPrompt: DEFAULT_EVALUATION_PROMPT,
    fallbackPrompt: DEFAULT_FALLBACK_PROMPT,
  };
}

export function renderFallbackPromptTemplate(
  template: string,
  values: {
    englishText: string;
    contextText: string;
    glossaryText: string;
    pronounContext: string;
  }
): string {
  let rendered = template
    .replaceAll('{englishText}', values.englishText)
    .replaceAll('{contextText}', values.contextText)
    .replaceAll('{context}', values.contextText)
    .replaceAll('{glossaryText}', values.glossaryText)
    .replaceAll('{pronounContext}', values.pronounContext);

  if (!template.includes('{englishText}')) {
    rendered = `${rendered}\nEnglish Source: ${values.englishText}`;
  }

  return rendered.trim();
}
