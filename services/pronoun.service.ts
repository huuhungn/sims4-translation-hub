import { z } from 'zod';
import { StructuredOutputParser } from '@langchain/core/output_parsers';
import { PromptTemplate } from '@langchain/core/prompts';
import { RunnableSequence } from '@langchain/core/runnables';
import { getChatModel, runWithOllamaChatSlot } from './ollama.service';
import { normalizePronounTokens } from '@/lib/pronoun-patterns';
import pronounReplacements from '@/data/pronoun-replacements.json';

const pronounPredictionSchema = z.object({
  subject: z.string(),
  object: z.string(),
  possessiveDependent: z.string(),
  possessiveIndependent: z.string(),
  reflexive: z.string(),
  reasoning: z.string(),
});

export interface VietnamesePronounPrediction {
  subject: string;
  object: string;
  possessiveDependent: string;
  possessiveIndependent: string;
  reflexive: string;
  reasoning: string;
}

export async function predictVietnamesePronoun(
  englishContext: string,
  pronouns: string[]
): Promise<VietnamesePronounPrediction> {
  const parser = StructuredOutputParser.fromZodSchema(pronounPredictionSchema);
  const llm = await getChatModel();

  const prompt = PromptTemplate.fromTemplate(`
You are a Vietnamese localization specialist for The Sims 4.

Task:
- Read the English context.
- Use the candidate English pronoun forms below as the semantic signal.
- Return the most culturally appropriate Vietnamese pronoun set for the sentence context.
- Prefer natural Vietnamese that fits social relationship, tone, and speaker intent.
- Do not output raw Sims 4 token syntax here. This is semantic guidance only.

English context:
{englishContext}

Pronoun forms:
{pronouns}

{format_instructions}
`);

  const chain = RunnableSequence.from([prompt, llm, parser]);
  return await runWithOllamaChatSlot(
    () =>
      chain.invoke({
        englishContext,
        pronouns: pronouns.join(', '),
        format_instructions: parser.getFormatInstructions(),
      }),
    { label: 'Vietnamese pronoun prediction' }
  );
}

export function previewPronounNormalization(text: string) {
  return normalizePronounTokens(text);
}

function extractPronounForms(source: string): string[] {
  const matches = source.match(/\{[MF]\d+\.([^}]+)\}/g) ?? [];
  const forms = matches
    .map((match) => {
      const tokenMatch = /\{[MF]\d+\.([^}]+)\}/.exec(match);
      return tokenMatch?.[1]?.trim() ?? '';
    })
    .filter((value) => value.length > 0);

  return [...new Set(forms)];
}

function getDeterministicPronounSummary(englishContext: string) {
  const normalized = normalizePronounTokens(englishContext);
  if (normalized.changes.length === 0) {
    return null;
  }

  const forms = [...new Set(normalized.changes.flatMap((change) => extractPronounForms(change.from)))];
  return {
    normalizedText: normalized.text,
    changes: normalized.changes,
    forms,
  };
}

export async function buildPronounAdvisoryContext(englishContext: string): Promise<string> {
  const summary = getDeterministicPronounSummary(englishContext);
  if (!summary) {
    return 'None';
  }

  const deterministicLines = summary.changes
    .slice(0, 5)
    .map((change) => `- ${change.from} -> ${change.to}`)
    .join('\n');

  const staticHintMap = new Map(
    (pronounReplacements as Array<{ male: string; female: string; token: string }>).map((entry) => [
      entry.token,
      `${entry.male}/${entry.female}`,
    ])
  );

  try {
    const prediction = await predictVietnamesePronoun(englishContext, summary.forms);

    return [
      'Detected Sims 4 gender-branch pronoun patterns.',
      'Deterministic normalization candidates:',
      deterministicLines,
      `Detected English pronoun forms: ${summary.forms.join(', ') || 'None'}`,
      `Recommended Vietnamese subjective pronoun: ${prediction.subject}`,
      `Recommended Vietnamese objective pronoun: ${prediction.object}`,
      `Recommended possessive dependent pronoun: ${prediction.possessiveDependent}`,
      `Recommended possessive independent pronoun: ${prediction.possessiveIndependent}`,
      `Recommended reflexive pronoun: ${prediction.reflexive}`,
      `Reasoning: ${prediction.reasoning}`,
      `Reference pronoun token families: ${[...staticHintMap.entries()]
        .map(([token, forms]) => `${token}=${forms}`)
        .join('; ')}`,
      'If candidates already preserve Sims 4 pronoun token logic correctly, prefer preservation over rewriting.',
    ].join('\n');
  } catch (error) {
    console.warn('[PronounService] Failed to predict Vietnamese pronoun guidance. Falling back to deterministic context.', error);

    return [
      'Detected Sims 4 gender-branch pronoun patterns.',
      'Deterministic normalization candidates:',
      deterministicLines,
      `Detected English pronoun forms: ${summary.forms.join(', ') || 'None'}`,
      'AI pronoun prediction unavailable; preserve Sims 4 token logic and prefer culturally natural Vietnamese if the candidate renders pronouns in plain text.',
    ].join('\n');
  }
}
