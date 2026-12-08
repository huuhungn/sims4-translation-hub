import { eq } from 'drizzle-orm';
import { db } from './index';
import { promptTemplates } from './schema';
import {
  DEFAULT_EVALUATION_PROMPT,
  DEFAULT_FALLBACK_PROMPT,
  PROMPT_RECOMMENDED_VERSION,
} from '../lib/prompt-defaults';
import { loadLocalEnvFile } from '../lib/load-local-env';

type SeedArgs = {
  force: boolean;
  modelName: string;
};

function readValue(args: string[], name: string): string | null {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] ?? null : null;
}

function parseArgs(argv = process.argv.slice(2)): SeedArgs {
  return {
    force: argv.includes('--force'),
    modelName: (readValue(argv, '--model') ?? process.env.OLLAMA_CHAT_MODEL ?? '').trim(),
  };
}

async function seedPromptConfig(args: SeedArgs) {
  const existing = await db
    .select({
      id: promptTemplates.id,
      modelName: promptTemplates.modelName,
    })
    .from(promptTemplates)
    .where(eq(promptTemplates.modelName, args.modelName))
    .limit(1);

  if (existing.length > 0 && !args.force) {
    console.log(
      `[db:seed-prompts] Prompt config for ${args.modelName} already exists; keeping existing row. Use --force to overwrite.`
    );
    return { action: 'kept', modelName: args.modelName };
  }

  if (existing.length > 0) {
    await db
      .update(promptTemplates)
      .set({
        evaluationPrompt: DEFAULT_EVALUATION_PROMPT,
        fallbackPrompt: DEFAULT_FALLBACK_PROMPT,
        updatedAt: new Date(),
      })
      .where(eq(promptTemplates.modelName, args.modelName));

    console.log(
      `[db:seed-prompts] Updated ${args.modelName} with Recommended ${PROMPT_RECOMMENDED_VERSION} prompts.`
    );
    return { action: 'updated', modelName: args.modelName };
  }

  await db.insert(promptTemplates).values({
    modelName: args.modelName,
    evaluationPrompt: DEFAULT_EVALUATION_PROMPT,
    fallbackPrompt: DEFAULT_FALLBACK_PROMPT,
  });

  console.log(
    `[db:seed-prompts] Inserted ${args.modelName} with Recommended ${PROMPT_RECOMMENDED_VERSION} prompts.`
  );
  return { action: 'inserted', modelName: args.modelName };
}

async function main() {
  loadLocalEnvFile();
  const args = parseArgs();
  if (!args.modelName) {
    // db:setup runs this in init-db; with no local model the app must still start.
    console.log('[db:seed-prompts] No local AI model configured; skipped. Pass --model <name> or set OLLAMA_CHAT_MODEL.');
    return;
  }
  await seedPromptConfig(args);
}

void main().catch((error) => {
  console.error('[db:seed-prompts] Failed to seed prompt configs.', error);
  process.exit(1);
});
