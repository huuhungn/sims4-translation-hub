import { and, desc, eq, or } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/db';
import { ragRetrievalTraces, translations } from '@/db/schema';
import { fail, ok } from '@/lib/api-response';
import { NotFoundError, ValidationError } from '@/lib/errors';
import { buildAiContextPack } from '@/services/ai-context-pack.service';
import { listWorkspaceOptions } from '@/services/translation-suggestions.service';

export const dynamic = 'force-dynamic';

const querySchema = z.object({
  translationId: z.coerce.number().int().positive().optional(),
  instanceId: z.string().trim().min(1).optional(),
  pack: z.string().trim().min(1).optional(),
});

const translationSelect = {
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
  candidateScores: translations.candidateScores,
  status: translations.status,
  confidenceScore: translations.confidenceScore,
  evaluatedAt: translations.evaluatedAt,
};

function normalizeCandidates(options: Awaited<ReturnType<typeof listWorkspaceOptions>>): string[] {
  return [...new Set(options.map((option) => option.suggestedText.trim()).filter(Boolean))];
}

async function resolveTranslation(input: z.infer<typeof querySchema>) {
  if (input.translationId) {
    const [row] = await db
      .select(translationSelect)
      .from(translations)
      .where(eq(translations.id, input.translationId))
      .limit(1);
    return row ?? null;
  }

  if (!input.instanceId) {
    throw new ValidationError('Provide translationId or instanceId to load a debug bundle.');
  }

  const where = input.pack
    ? and(
        eq(translations.instanceId, input.instanceId),
        or(eq(translations.dlcTag, input.pack), eq(translations.sourceScopeKey, input.pack))
      )
    : eq(translations.instanceId, input.instanceId);

  const rows = await db
    .select(translationSelect)
    .from(translations)
    .where(where)
    .orderBy(desc(translations.updatedAt), desc(translations.id))
    .limit(2);

  if (rows.length > 1 && !input.pack) {
    throw new ValidationError('Multiple translations match this instanceId. Provide pack to disambiguate.');
  }

  return rows[0] ?? null;
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const parsed = querySchema.parse({
      translationId: url.searchParams.get('translationId') ?? undefined,
      instanceId: url.searchParams.get('instanceId') ?? undefined,
      pack: url.searchParams.get('pack') ?? undefined,
    });

    const translation = await resolveTranslation(parsed);
    if (!translation) {
      throw new NotFoundError('Translation', parsed.translationId ?? parsed.instanceId ?? 'debug-bundle');
    }

    const options = await listWorkspaceOptions(translation.id);
    const [latestTrace] = await db
      .select()
      .from(ragRetrievalTraces)
      .where(eq(ragRetrievalTraces.translationId, translation.id))
      .orderBy(desc(ragRetrievalTraces.createdAt), desc(ragRetrievalTraces.id))
      .limit(1);

    const contextPack = await buildAiContextPack({
      ...translation,
      candidates: normalizeCandidates(options),
    }, {
      action: 'debug_bundle',
      persistTrace: false,
    });

    return ok({
      readOnly: true,
      mcpSafe: true,
      translation,
      options,
      candidateScores: translation.candidateScores ?? [],
      contextPack,
      latestTrace: latestTrace ?? null,
      diagnostics: {
        contextProfile: contextPack.contextProfile,
        retrievalPlan: contextPack.retrievalPlan,
        qualityHints: contextPack.qualityHints,
        sourceCacheStats: contextPack.sourceCacheStats,
        latencyBreakdown: contextPack.latencyBreakdown,
        qualityWarnings: contextPack.qualityWarnings,
        operationalWarnings: contextPack.operationalWarnings,
      },
    });
  } catch (error) {
    return fail(error);
  }
}
