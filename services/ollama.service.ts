import { env } from '@/lib/env';
import { OllamaError } from '@/lib/errors';
import { ChatOllama } from '@langchain/ollama';

/**
 * Validates if a required model exists in the configured Ollama instance.
 * Throws a descriptive error if the model is missing or if Ollama is unreachable.
 * @param modelName The name of the model to check (e.g., 'nous-hermes2:latest')
 */
export async function verifyModelExists(modelName: string): Promise<void> {
  try {
    const response = await fetch(`${env.OLLAMA_BASE_URL}/api/tags`);
    
    if (!response.ok) {
      throw new OllamaError(`Failed to fetch Ollama tags: ${response.statusText}`);
    }

    const data = await response.json() as { models: Array<{ name: string }> };
    const modelExists = data.models.some((m) => m.name === modelName);

    if (!modelExists) {
      throw new OllamaError(
        `Model '${modelName}' is not available locally. ` +
        `Please run: \`ollama pull ${modelName}\` on your Ollama host.`
      );
    }
  } catch (error) {
    if (error instanceof OllamaError) throw error;
    
    throw new OllamaError(
      `Could not connect to Ollama at ${env.OLLAMA_BASE_URL}. Ensure Ollama is running.`,
      error
    );
  }
}

/**
 * Creates and returns a configured LangChain ChatOllama instance.
 * Performs a defensive check to ensure the model exists before initialization.
 */
export async function getChatModel(): Promise<ChatOllama> {
  await verifyModelExists(env.OLLAMA_CHAT_MODEL);

  return new ChatOllama({
    baseUrl: env.OLLAMA_BASE_URL,
    model: env.OLLAMA_CHAT_MODEL,
    temperature: 0.1, // Low temperature for deterministic evaluation
    maxRetries: 2,
  });
}
