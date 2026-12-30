import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { env } from '@/lib/env';
import { AppError, formatErrorResponse } from '@/lib/errors';
import { normalizeEvaluationMode } from '@/lib/evaluation-mode';
import { getWorkspaceBulkAiQueue, type WorkspaceBulkAiJobData } from '@/lib/queue';
import { resolveRequestActor } from '@/lib/request-actor';
import { getWorkspaceBulkAiJobId } from '@/lib/workspace-queue-utils';
import { getRagHealthReport } from '@/services/rag-health.service';
import {
  clearStopRequest,
  createUiFullTranslateRunId,
  getFullTranslateJobRunId,
  getFullTranslateSnapshot,
  readState,
  RUN_ID_PATTERN,
} from './shared';

export const dynamic = 'force-dynamic';

const requestSchema = z.object({
  runId: z.string().trim().regex(RUN_ID_PATTERN).optional(),
  resumeLatest: z.boolean().optional().default(true),
  clearStop: z.boolean().optional().default(false),
  startAfterId: z.number().int().positive().nullable().optional(),
  limit: z.number().int().min(1).max(10000).optional(),
  windowSize: z.number().int().min(1).max(50).optional(),
  translateChunkSize: z.number().int().min(1).max(50).optional(),
  evaluateChunkSize: z.number().int().min(1).max(50).optional(),
  rowTimeoutMs: z.number().int().min(10_000).max(10 * 60_000).optional(),
  evaluationMode: z.enum(['quality', 'balanced', 'latency', 'deep']).optional(),
  maxLlmOptions: z.number().int().min(1).max(12).optional(),
  includeApprovedWarnings: z.boolean().optional().default(false),
  deepReviewLimit: z.number().int().min(0).max(50).optional(),
  stopAfterWindow: z.boolean().optional().default(false),
  timeoutMs: z.number().int().min(60_000).optional(),
  intervalMs: z.number().int().min(1000).max(60_000).optional(),
});


async function assertFullTranslatePreflightReady(): Promise<void> {
  const health = await getRagHealthReport({ strictOllama: true });
  const blockers = [
    health.ollama.ok ? null : `RAG embedding is unavailable: ${health.ollama.error ?? 'unknown error'}`,
    health.ollamaChat.ok ? null : `Chat model is unavailable: ${health.ollamaChat.error ?? health.ollamaChat.skippedReason ?? 'unknown error'}`,
  ].filter((blocker): blocker is string => Boolean(blocker));
  if (blockers.length > 0) {
    throw new AppError(`Full Translate preflight failed. ${blockers.join(' ')}`, 412, 'FULL_TRANSLATE_PREFLIGHT_FAILED');
  }
}

async function parseRequestJson(request: NextRequest): Promise<unknown> {
  const text = await request.text();
  return text.trim() ? JSON.parse(text) : {};
}

export async function GET() {
  try {
    return NextResponse.json({
      success: true,
      data: await getFullTranslateSnapshot(),
    });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}

export async function POST(request: NextRequest) {
  try {
    const parsed = requestSchema.parse(await parseRequestJson(request));
    // Before clearStopRequest: a request without an actor must leave the stop request in place.
    const requestedBy = await resolveRequestActor(request);
    const snapshot = await getFullTranslateSnapshot();
    if (snapshot.liveJob) {
      return NextResponse.json({
        success: true,
        message: 'Full Translate is already running.',
        data: {
          queued: false,
          existingJobId: snapshot.liveJob.id,
          jobId: snapshot.liveJob.id,
          runId: getFullTranslateJobRunId(snapshot.liveJob) ?? snapshot.latestState?.runId ?? null,
          resumed: Boolean(snapshot.latestState?.canResume),
          status: await getFullTranslateSnapshot(),
        },
      });
    }

    const latestRunId = snapshot.latestState?.runId ?? null;
    const explicitState = parsed.runId ? await readState(parsed.runId) : null;
    const resumeState =
      parsed.runId && explicitState
        ? explicitState
        : parsed.resumeLatest && snapshot.latestState?.canResume
          ? await readState(latestRunId as string)
          : !parsed.runId && parsed.clearStop && latestRunId
            ? await readState(latestRunId)
            : null;
    const runId = parsed.runId ?? resumeState?.runId ?? createUiFullTranslateRunId();
    const shouldResume = Boolean(resumeState);
    if (parsed.clearStop && shouldResume) {
      await clearStopRequest(runId);
    }
    await assertFullTranslatePreflightReady();

    const evaluationMode = normalizeEvaluationMode(parsed.evaluationMode, env.EVALUATION_DEFAULT_MODE);
    const queue = getWorkspaceBulkAiQueue();
    const jobId = getWorkspaceBulkAiJobId('full_translate');
    const data: WorkspaceBulkAiJobData = {
      operation: 'full_translate',
      filters: {},
      requestedAt: new Date().toISOString(),
      requestedBy,
      chunkSize: 1,
      runId,
      resume: shouldResume,
      clearStop: parsed.clearStop,
      startAfterId: parsed.startAfterId ?? null,
      limit: parsed.limit ?? 10000,
      windowSize: parsed.windowSize ?? 25,
      translateChunkSize: parsed.translateChunkSize ?? env.BATCH_TRANSLATE_CHUNK_SIZE,
      evaluateChunkSize: parsed.evaluateChunkSize ?? env.EVALUATION_BATCH_SIZE,
      rowTimeoutMs: parsed.rowTimeoutMs ?? env.EVALUATION_QUALITY_ROW_TIMEOUT_MS,
      evaluationMode,
      maxLlmOptions: parsed.maxLlmOptions ?? env.EVALUATION_QUALITY_MAX_LLM_OPTIONS,
      includeApprovedWarnings: parsed.includeApprovedWarnings,
      deepReviewLimit: parsed.deepReviewLimit ?? 5,
      stopAfterWindow: parsed.stopAfterWindow,
      timeoutMs: parsed.timeoutMs ?? env.AI_JOB_LLM_TIMEOUT_MS,
      intervalMs: parsed.intervalMs ?? 5000,
    };

    await queue.add('workspace-bulk-ai', data, { jobId });

    return NextResponse.json({
      success: true,
      message: shouldResume ? `Queued Full Translate resume for ${runId}.` : `Queued Full Translate run ${runId}.`,
      data: {
        queued: true,
        jobId,
        runId,
        resumed: shouldResume,
        status: await getFullTranslateSnapshot(),
      },
    });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
