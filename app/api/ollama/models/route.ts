import { NextResponse } from 'next/server';
import { env } from '@/lib/env';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const res = await fetch(`${env.OLLAMA_BASE_URL}/api/tags`);
    if (!res.ok) {
      return NextResponse.json({ success: false, error: 'Failed to fetch from Ollama' }, { status: 503 });
    }
    const data = await res.json();
    const models = data.models?.map((m: any) => m.name).filter((name: string) => !name.includes('bge-m3')) || [];
    return NextResponse.json({ success: true, models });
  } catch (error) {
    console.error('Ollama connection error:', error);
    return NextResponse.json({ success: false, error: 'Ollama is unreachable' }, { status: 503 });
  }
}
