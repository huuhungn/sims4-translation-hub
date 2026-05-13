import { NextRequest } from 'next/server';
import { z } from 'zod';
import { db } from '@/db';
import { translations, translationSuggestions } from '@/db/schema';
import { and, eq } from 'drizzle-orm';
import { generateStreamingTranslation } from '@/services/streaming-generation.service';
import {
  completeProcessingAiSuggestion,
  failProcessingAiSuggestion,
} from '@/services/translation-suggestions.service';
import type { TranslationForEvaluation } from '@/services/translation.service';
import type { CandidateScore } from '@/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const querySchema = z.object({
  translationId: z.coerce.number().int().positive(),
  suggestionId: z.coerce.number().int().positive().optional(),
});

/**
 * SSE endpoint for streaming AI translation generation.
 * Client connects via EventSource, receives tokens in real-time,
 * and gets a final result with the complete translation.
 *
 * Events:
 * - `token`: partial text chunk from LLM
 * - `done`: final validated translation { text, valid }
 * - `error`: error message { message }
 */
export async function GET(request: NextRequest) {
  const parsed = querySchema.safeParse({
    translationId: request.nextUrl.searchParams.get('translationId'),
    suggestionId: request.nextUrl.searchParams.get('suggestionId') ?? undefined,
  });

  if (!parsed.success) {
    return new Response(
      JSON.stringify({ success: false, error: 'Invalid translationId parameter' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const { translationId, suggestionId } = parsed.data;

  // Fetch translation data
  const [row] = await db
    .select({
      id: translations.id,
      instanceId: translations.instanceId,
      projectId: translations.projectId,
      fileId: translations.fileId,
      dlcTag: translations.dlcTag,
      categoryTag: translations.categoryTag,
      sourceScopeKind: translations.sourceScopeKind,
      sourceScopeKey: translations.sourceScopeKey,
      sourceLabel: translations.sourceLabel,
      englishText: translations.englishText,
      vietnameseText: translations.vietnameseText,
      aiSuggestion: translations.aiSuggestion,
      status: translations.status,
      candidates: translations.candidates,
      candidateScores: translations.candidateScores,
    })
    .from(translations)
    .where(eq(translations.id, translationId))
    .limit(1);

  if (!row) {
    return new Response(
      JSON.stringify({ success: false, error: `Translation #${translationId} not found` }),
      { status: 404, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const [streamSuggestion] = suggestionId
    ? await db
        .select({
          id: translationSuggestions.id,
          translationId: translationSuggestions.translationId,
          source: translationSuggestions.source,
          status: translationSuggestions.status,
          createdBy: translationSuggestions.createdBy,
        })
        .from(translationSuggestions)
        .where(
          and(
            eq(translationSuggestions.id, suggestionId),
            eq(translationSuggestions.translationId, translationId)
          )
        )
        .limit(1)
    : [null];

  if (suggestionId && !streamSuggestion) {
    return new Response(
      JSON.stringify({ success: false, error: `AI suggestion #${suggestionId} not found for translation #${translationId}` }),
      { status: 404, headers: { 'Content-Type': 'application/json' } }
    );
  }

  if (streamSuggestion && (streamSuggestion.source !== 'ai' || streamSuggestion.status !== 'processing')) {
    return new Response(
      JSON.stringify({ success: false, error: 'AI suggestion is not available for streaming completion' }),
      { status: 409, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const translation: TranslationForEvaluation = {
    ...row,
    candidates: Array.isArray(row.candidates)
      ? (row.candidates as string[]).filter((c): c is string => typeof c === 'string')
      : [],
    candidateScores: (row.candidateScores as CandidateScore[] | null) ?? null,
  };

  // Create SSE stream
  const encoder = new TextEncoder();
  const abortController = new AbortController();
  let completed = false;
  let failed = false;

  async function failStreamSuggestion(reason: string) {
    if (!streamSuggestion || completed || failed) return;
    failed = true;
    await failProcessingAiSuggestion({
      suggestionId: streamSuggestion.id,
      reason,
      failedBy: streamSuggestion.createdBy || 'system',
    }).catch((error) => {
      console.warn('[stream-suggestion] Failed to mark streamed suggestion as failed.', error);
    });
  }

  // Clean up on client disconnect
  request.signal.addEventListener('abort', () => {
    abortController.abort();
  });

  const stream = new ReadableStream({
    async start(controller) {
      function sendEvent(event: string, data: unknown) {
        const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
        try {
          controller.enqueue(encoder.encode(payload));
        } catch {
          // Stream already closed
        }
      }

      let sentError = false;
      try {
        await generateStreamingTranslation(
          translation,
          {
            onToken(token) {
              sendEvent('token', { token });
            },
            async onDone(fullText, valid) {
              const suggestion = streamSuggestion
                ? await completeProcessingAiSuggestion({
                    suggestionId: streamSuggestion.id,
                    suggestedText: fullText,
                    evaluationReason: valid
                      ? 'Generated by streaming AI suggestion.'
                      : 'Generated by streaming AI suggestion; protected syntax requires review.',
                    completedBy: streamSuggestion.createdBy || 'system',
                  })
                : null;
              completed = true;
              sendEvent('done', { text: fullText, valid, translationId, suggestion });
            },
            onError(message) {
              sentError = true;
              sendEvent('error', { message });
            },
          },
          abortController.signal
        );
      } catch (error) {
        if (abortController.signal.aborted) {
          await failStreamSuggestion('Stream cancelled by editor before completion.');
        } else {
          const message = error instanceof Error ? error.message : 'Stream generation failed';
          await failStreamSuggestion(message);
          if (!sentError) {
            sendEvent('error', { message });
          }
        }
      } finally {
        if (abortController.signal.aborted && !completed) {
          await failStreamSuggestion('Stream cancelled by editor before completion.');
        }
        try {
          controller.close();
        } catch {
          // Already closed
        }
      }
    },
    cancel() {
      abortController.abort();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
