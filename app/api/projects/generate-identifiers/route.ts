import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { formatErrorResponse } from '@/lib/errors';
import { generateUniqueProjectIdentifiers } from '@/services/project.service';

export const dynamic = 'force-dynamic';

const requestSchema = z.object({
  modName: z.string().trim().min(1),
  author: z.string().trim().optional().nullable(),
});

export async function POST(request: NextRequest) {
  try {
    const input = requestSchema.parse(await request.json());
    const result = await generateUniqueProjectIdentifiers(input);

    return NextResponse.json({
      success: true,
      data: {
        modId: result.modId,
        modPrefix: result.modPrefix,
      },
    });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
