import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function POST() {
  return NextResponse.json(
    {
      success: false,
      deprecated: true,
      error: {
        code: 'DEPRECATED_ENDPOINT',
        message: 'Use POST /api/workspace/evaluate with { translationIds: number[] } instead.',
      },
    },
    { status: 410 }
  );
}
