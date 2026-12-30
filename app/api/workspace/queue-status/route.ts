import { NextRequest, NextResponse } from 'next/server';
import { formatErrorResponse } from '@/lib/errors';
import { buildQueueStatusResponse } from '@/services/workspace/queue-status.service';

export const dynamic = 'force-dynamic';

const MAX_TRACKED_TRANSLATION_IDS = 250;

function normalizeTranslationIds(value: unknown): number[] {
  const raw =
    typeof value === 'string'
      ? value.split(',')
      : Array.isArray(value)
        ? value
        : [];
  return [
    ...new Set(
      raw
        .map((value) => Number(String(value).trim()))
        .filter((value) => Number.isInteger(value) && value > 0)
    ),
  ].slice(0, MAX_TRACKED_TRANSLATION_IDS);
}

function parseTranslationIds(request: NextRequest): number[] {
  return normalizeTranslationIds(request.nextUrl.searchParams.get('translationIds'));
}

async function parseTranslationIdsBody(request: NextRequest): Promise<number[]> {
  try {
    const body = (await request.json()) as { translationIds?: unknown } | null;
    return normalizeTranslationIds(body?.translationIds);
  } catch {
    return [];
  }
}

export async function GET(request: NextRequest) {
  try {
    return NextResponse.json({ success: true, data: await buildQueueStatusResponse(parseTranslationIds(request)) });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}

export async function POST(request: NextRequest) {
  try {
    return NextResponse.json({ success: true, data: await buildQueueStatusResponse(await parseTranslationIdsBody(request)) });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
