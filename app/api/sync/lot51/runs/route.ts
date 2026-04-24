import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

function retiredResponse() {
  return NextResponse.json(
    {
      success: false,
      error: {
        code: 'ENDPOINT_RETIRED',
        message:
          'Lot51 web-sync run history is retired. Use the Dictionary Explorer and manual upload APIs instead.',
      },
    },
    { status: 410 }
  );
}

export async function GET() {
  return retiredResponse();
}

export async function DELETE() {
  return retiredResponse();
}
