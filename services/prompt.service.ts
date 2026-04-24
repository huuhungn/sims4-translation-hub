import { db } from '@/db';
import { promptTemplates } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { env } from '@/lib/env';
import { getDefaultPromptConfig } from '@/lib/prompt-defaults';

export interface PromptConfig {
  evaluationPrompt: string;
  fallbackPrompt: string;
}

/**
 * Fetches the active prompt templates for the currently configured LLM model.
 * Demonstrates a Defensive Skill: If the database is unreachable or no tailored
 * prompt exists for the current model, it returns a robust, hardcoded fallback.
 */
export async function getActivePrompts(): Promise<PromptConfig> {
  const modelName = env.OLLAMA_CHAT_MODEL;
  const defaults = getDefaultPromptConfig();
  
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
    evaluationPrompt: defaults.evaluationPrompt,
    fallbackPrompt: defaults.fallbackPrompt,
  };
}
