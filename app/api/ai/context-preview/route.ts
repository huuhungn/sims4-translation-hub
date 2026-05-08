import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/db';
import { translations } from '@/db/schema';
import { fail, ok } from '@/lib/api-response';
import { renderFallbackPromptTemplate } from '@/lib/prompt-defaults';
import { buildAiContextPack, aiContextPackToPromptValues } from '@/services/ai-context-pack.service';
import { getActivePrompts } from '@/services/prompt.service';
import { NotFoundError } from '@/lib/errors';

export const dynamic = 'force-dynamic';

const querySchema = z.object({
  translationId: z.coerce.number().int().positive().optional(),
});

function normalizeCandidates(value: unknown): string[] {
  return Array.isArray(value)
    ? value.map((item) => String(item ?? '').trim()).filter((item) => item.length > 0)
    : [];
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const parsed = querySchema.parse({
      translationId: url.searchParams.get('translationId') ?? undefined,
    });

    const selectShape = {
      id: translations.id,
      instanceId: translations.instanceId,
      projectId: translations.projectId,
      fileId: translations.fileId,
      sourceScopeKind: translations.sourceScopeKind,
      sourceScopeKey: translations.sourceScopeKey,
      sourceLabel: translations.sourceLabel,
      dlcTag: translations.dlcTag,
      categoryTag: translations.categoryTag,
      englishText: translations.englishText,
      vietnameseText: translations.vietnameseText,
      aiSuggestion: translations.aiSuggestion,
      candidates: translations.candidates,
    };

    const rows = parsed.translationId
      ? await db.select(selectShape).from(translations).where(eq(translations.id, parsed.translationId)).limit(1)
      : await db.select(selectShape).from(translations).orderBy(desc(translations.updatedAt), desc(translations.id)).limit(1);

    const translation = rows[0];
    if (!translation) {
      throw new NotFoundError('Translation', parsed.translationId ?? 'sample');
    }

    const contextPack = await buildAiContextPack(
      {
        ...translation,
        candidates: normalizeCandidates(translation.candidates),
      },
      { vectorTimeoutMs: 8_000 }
    );
    const prompts = await getActivePrompts();
    const renderedFallbackPrompt = renderFallbackPromptTemplate(
      prompts.fallbackPrompt,
      aiContextPackToPromptValues(translation, contextPack)
    );

    return ok({
      translation: {
        id: translation.id,
        instanceId: translation.instanceId,
        dlcTag: translation.dlcTag,
        sourceScopeKind: translation.sourceScopeKind,
        sourceScopeKey: translation.sourceScopeKey,
        englishText: translation.englishText,
      },
      contextPack,
      renderedFallbackPrompt,
      evaluationPrompt: prompts.evaluationPrompt,
    });
  } catch (error) {
    return fail(error);
  }
}
