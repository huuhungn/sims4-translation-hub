import { db } from '@/db';
import { promptTemplates } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { env } from '@/lib/env';
import { getDefaultPromptConfig } from '@/lib/prompt-defaults';

export interface PromptConfig {
  evaluationPrompt: string;
  fallbackPrompt: string;
}

const PROMPT_CACHE_TTL_MS = 60_000;

let promptCache: { config: PromptConfig; fetchedAt: number; modelName: string } | null = null;

function getPromptAliasCandidates(modelName: string): string[] {
  const trimmed = modelName.trim();
  const candidates = [trimmed];
  const [base, tag] = trimmed.split(':', 2);

  if (base && tag && tag !== 'latest') {
    candidates.push(`${base}:latest`);
  }

  return [...new Set(candidates.filter(Boolean))];
}

/**
 * Fetches the active prompt templates for the currently configured LLM model.
 * Results are cached in memory for 60 seconds to avoid redundant DB queries
 * during batch evaluation runs.
 */
export async function getActivePrompts(): Promise<PromptConfig> {
  const modelName = env.OLLAMA_CHAT_MODEL;
  const now = Date.now();

  if (promptCache && promptCache.modelName === modelName && now - promptCache.fetchedAt < PROMPT_CACHE_TTL_MS) {
    return promptCache.config;
  }

  const defaults = getDefaultPromptConfig();

  try {
    const candidates = getPromptAliasCandidates(modelName);
    for (const candidateModelName of candidates) {
      const rows = await db
        .select()
        .from(promptTemplates)
        .where(eq(promptTemplates.modelName, candidateModelName))
        .limit(1);

      if (rows.length > 0) {
        const config: PromptConfig = {
          evaluationPrompt: rows[0].evaluationPrompt,
          fallbackPrompt: rows[0].fallbackPrompt,
        };
        promptCache = { config, fetchedAt: now, modelName };
        if (candidateModelName !== modelName) {
          console.log(`[PromptService] Using prompts from ${candidateModelName} for ${modelName}.`);
        }
        return config;
      }
    }
    console.log(`[PromptService] No custom prompts found for ${modelName}. Using hardcoded defaults.`);
  } catch (error) {
    console.error(`[PromptService] Error fetching prompts for ${modelName}. Defaulting to hardcoded templates.`, error);
  }

  const fallbackConfig: PromptConfig = {
    evaluationPrompt: defaults.evaluationPrompt,
    fallbackPrompt: defaults.fallbackPrompt,
  };
  promptCache = { config: fallbackConfig, fetchedAt: now, modelName };
  return fallbackConfig;
}

export async function listPromptTemplates() {
  return db.select().from(promptTemplates).orderBy(promptTemplates.modelName);
}

export async function savePromptTemplate({ modelName, evaluationPrompt, fallbackPrompt }: PromptConfig & { modelName: string }) {
  // Upsert logic (insert or update if modelName exists)
  const existing = await db.select().from(promptTemplates).where(eq(promptTemplates.modelName, modelName)).limit(1);

  if (existing.length > 0) {
    await db.update(promptTemplates)
      .set({ evaluationPrompt, fallbackPrompt, updatedAt: new Date() })
      .where(eq(promptTemplates.modelName, modelName));
  } else {
    await db.insert(promptTemplates).values({ modelName, evaluationPrompt, fallbackPrompt });
  }
}
