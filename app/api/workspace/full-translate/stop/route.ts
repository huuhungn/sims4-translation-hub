import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { formatErrorResponse } from '@/lib/errors';
import { resolveRequestActor } from '@/lib/request-actor';
import {
  getFullTranslateJobRunId,
  getFullTranslateSnapshot,
  writeStopRequest,
  RUN_ID_PATTERN,
} from '../shared';

export const dynamic = 'force-dynamic';

const stopSchema = z.object({
  runId: z.string().trim().regex(RUN_ID_PATTERN).optional(),
  reason: z.string().trim().max(500).optional(),
});

async function parseRequestJson(request: NextRequest): Promise<unknown> {
  const text = await request.text();
  return text.trim() ? JSON.parse(text) : {};
}

export async function POST(request: NextRequest) {
  try {
    const parsed = stopSchema.parse(await parseRequestJson(request));
    const snapshot = await getFullTranslateSnapshot();
    const targetRunId =
      parsed.runId ??
      getFullTranslateJobRunId(snapshot.liveJob) ??
      snapshot.latestState?.runId ??
      getFullTranslateJobRunId(snapshot.latestJob);

    if (!targetRunId) {
      return NextResponse.json({
        success: true,
        message: 'No Full Translate run exists yet.',
        data: {
          stopRequested: false,
          runId: null,
          stopRequest: null,
          status: snapshot,
        },
      });
    }

    if (!snapshot.liveJob && snapshot.latestState?.done) {
      return NextResponse.json({
        success: true,
        message: 'Latest Full Translate run is already done.',
        data: {
          stopRequested: false,
          runId: targetRunId,
          stopRequest: null,
          status: snapshot,
        },
      });
    }

    const stopRequest = await writeStopRequest({
      runId: targetRunId,
      requestedBy: await resolveRequestActor(request),
      reason: parsed.reason ?? 'Safe stop requested from AI Tasks.',
    });
    const status = await getFullTranslateSnapshot();

    return NextResponse.json({
      success: true,
      message: snapshot.liveJob
        ? 'Safe stop requested. Full Translate will pause after the current window/checkpoint.'
        : 'Safe stop request saved for the latest resumable Full Translate run.',
      data: {
        stopRequested: true,
        runId: targetRunId,
        stopRequest,
        status,
      },
    });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
