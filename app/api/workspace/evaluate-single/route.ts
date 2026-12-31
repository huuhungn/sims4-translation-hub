import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, ok } from '@/app/api/_lib/api-response';
import { resolveRequestActor } from '@/lib/request-actor';
import { hashSourceText } from '@/domain/evaluation/freshness';
import { evaluateSingleTranslationText } from '@/services/evaluation.service';
import { recordWorkspaceOptionEvaluationScore } from '@/services/translation-suggestions.service';
import { listTranslationsForBatchTranslation } from '@/services/translation.service';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  projectId: z.string().min(1),
  englishText: z.string().min(1),
  vietnameseText: z.string().min(1),
  translationId: z.number().int().positive().optional(),
  suggestionId: z.number().int().positive().optional(),
  optionKey: z.string().regex(/^(suggestion|history):\d+$/).optional(),
});

export async function POST(request: NextRequest) {
  try {
    const params = paramsSchema.parse(await request.json());
    // Before the evaluation: the sign-in may expire while the model answers.
    const actor = await resolveRequestActor(request);
    // Also before the evaluation: an import may change the source while the model answers.
    const [row] = params.translationId ? await listTranslationsForBatchTranslation([params.translationId]) : [];
    // The workspace page sends the current source, which can be newer than the row's `english_text`, and the MCP tool
    // trims it. A text that is not the stored one gets no hash: a hash would make the new score stale at once.
    const sourceHash =
      row?.englishText.trim() === params.englishText.trim() ? hashSourceText(row.englishText) : undefined;
    const result = await evaluateSingleTranslationText(
      params.projectId,
      params.englishText,
      params.vietnameseText
    );
    const optionKey =
      params.optionKey ??
      (params.suggestionId ? `suggestion:${params.suggestionId}` : null);
    const suggestion =
      params.translationId && optionKey
        ? await recordWorkspaceOptionEvaluationScore({
            translationId: params.translationId,
            optionKey,
            suggestedText: params.vietnameseText,
            score: result.score,
            scorePercent: result.scorePercent,
            absoluteScore: result.absoluteScore,
            relativeRank: result.relativeRank,
            qualityVerdict: result.qualityVerdict,
            reasoning: result.reasoning,
            rubric: result.rubric,
            riskFlags: result.riskFlags,
            mqmErrors: result.mqmErrors,
            languageStatus: result.languageStatus,
            formatStatus: result.formatStatus,
            autoApproveEligible: false,
            autoApproveBlockedReason:
              result.autoApproveBlockedReason ?? 'Run Evaluate Options to compare all options before recommending one.',
            evaluationVersion: result.evaluationVersion,
            promptHash: result.promptHash,
            modelName: result.modelName,
            contextPackHash: result.contextPackHash,
            sourceHash,
            evaluatedAt: result.evaluatedAt,
            ragTrustLevel: result.ragTrustLevel,
            ragEvidenceSummary: result.ragEvidenceSummary,
            evidenceWarnings: result.evidenceWarnings,
            qualityWarnings: result.qualityWarnings,
            operationalWarnings: result.operationalWarnings,
            rerankUsed: result.rerankUsed,
            retrievalVersion: result.retrievalVersion,
            contextCompleteness: result.contextCompleteness,
            evaluatedBy: actor,
          })
        : null;

    return ok({
      ...result,
      suggestion,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return fail(error);
    }
    console.error('Single evaluation failed:', error);
    return fail(error);
  }
}
