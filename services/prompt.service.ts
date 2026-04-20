import { db } from '@/db';
import { promptTemplates } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { env } from '@/lib/env';

export interface PromptConfig {
  evaluationPrompt: string;
  fallbackPrompt: string;
}

const DEFAULT_EVALUATION_PROMPT = `You are an expert QA linguist specializing in the video game 'The Sims 4'. Your task is to evaluate the Vietnamese translation of an English in-game string. The tone should be quirky, playful, and natural for gamers. Evaluate the provided translation based on accuracy and context. Return your evaluation strictly in JSON format with two keys: "score" (integer from 1 to 10) and "reason" (short explanation).
English Source: {englishText}
Context Documents:
{contextText}

Vietnamese Candidates:
{optionsString}

{format_instructions}`;

const DEFAULT_FALLBACK_PROMPT = `You are a professional game localizer for 'The Sims 4'. Translate the following English string into Vietnamese. Keep the signature quirky, fun, and slightly sarcastic tone of The Sims universe. Do not include any explanations or quotes, return ONLY the translated Vietnamese text.
English Source: {englishText}
Context Documents:
{contextText}`;

/**
 * Fetches the active prompt templates for the currently configured LLM model.
 * Demonstrates a Defensive Skill: If the database is unreachable or no tailored
 * prompt exists for the current model, it returns a robust, hardcoded fallback.
 */
export async function getActivePrompts(): Promise<PromptConfig> {
  const modelName = env.OLLAMA_CHAT_MODEL;
  
  try {
    const rows = await db
      .select()
      .from(promptTemplates)
      .where(eq(promptTemplates.modelName, modelName))
      .limit(1);

    if (rows.length > 0) {
      return {
        evaluationPrompt: rows[0].evaluationPrompt,
        fallbackPrompt: rows[0].fallbackPrompt,
      };
    }
    console.log(`[PromptService] No custom prompts found for ${modelName}. Using hardcoded defaults.`);
  } catch (error) {
    console.error(`[PromptService] Error fetching prompts for ${modelName}. Defaulting to hardcoded templates.`, error);
  }

  return {
    evaluationPrompt: DEFAULT_EVALUATION_PROMPT,
    fallbackPrompt: DEFAULT_FALLBACK_PROMPT,
  };
}
