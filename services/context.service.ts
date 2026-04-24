import { db } from '@/db';
import { translationContexts } from '@/db/schema';
import { env } from '@/lib/env';
import { isRelevantVectorDistance } from '@/lib/vector-thresholds';
import { verifyModelExists } from './ollama.service';
import { OllamaEmbeddings } from '@langchain/ollama';
import { sql, eq } from 'drizzle-orm';
import { DatabaseError } from '@/lib/errors';

/**
 * Generates embeddings for the provided text and saves it to the database
 * if it doesn't already exist for the given instanceId.
 */
export async function saveTranslationContext(
  instanceId: string,
  englishText: string,
  metadata?: Record<string, unknown>
): Promise<void> {
  const existing = await db
    .select({ id: translationContexts.id })
    .from(translationContexts)
    .where(eq(translationContexts.instanceId, instanceId))
    .limit(1);

  if (existing.length > 0) return;

  const embeddings = await getEmbeddingsModel();
  const queryVector = await embeddings.embedQuery(englishText);

  await db.insert(translationContexts).values({
    instanceId,
    englishText,
    embedding: queryVector,
    metadata,
  });
}

/**
 * Creates and returns a configured LangChain OllamaEmbeddings instance.
 * Ensures the embedding model exists locally.
 */
export async function getEmbeddingsModel(): Promise<OllamaEmbeddings> {
  await verifyModelExists(env.OLLAMA_EMBED_MODEL);

  return new OllamaEmbeddings({
    baseUrl: env.OLLAMA_BASE_URL,
    model: env.OLLAMA_EMBED_MODEL,
    maxRetries: 2,
  });
}

export interface ContextResult {
  englishText: string;
  distance: number;
}

/**
 * Retrieves the most semantically similar context documents from the database
 * using pgvector cosine distance.
 * 
 * @param englishText The source text to embed and search for
 * @param limit The number of top results to return
 * @returns Array of matching context texts
 */
export async function getTranslationContext(
  englishText: string,
  limit: number = 3
): Promise<ContextResult[]> {
  try {
    const embeddings = await getEmbeddingsModel();
    const queryVector = await embeddings.embedQuery(englishText);
    
    // Format vector for postgres driver: '[1.1, 2.2, ...]'
    const vectorString = `[${queryVector.join(',')}]`;

    // Perform cosine distance search (<=> operator)
    // Ordered by distance ASC (lower distance = higher similarity)
    const results = await db
      .select({
        englishText: translationContexts.englishText,
        // Drizzle trick for distance: sql\`${column} <=> ${vectorString}\`
        distance: sql<number>`${translationContexts.embedding} <=> ${vectorString}::vector(1024)`,
      })
      .from(translationContexts)
      .orderBy(sql`${translationContexts.embedding} <=> ${vectorString}::vector(1024)`)
      .limit(limit);

    return results.filter((result) => isRelevantVectorDistance(result.distance));
  } catch (error) {
    throw new DatabaseError(
      `Failed to retrieve translation context for text: "${englishText}"`,
      error
    );
  }
}
