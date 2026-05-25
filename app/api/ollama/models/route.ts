import { NextResponse } from 'next/server';
import { env } from '@/lib/env';
import { createOllamaFetch } from '@/services/ollama.service';
import { getEvaluationChatModelName } from '@/lib/evaluation-model';
import { getTranslationDraftModelName, getTranslationDraftProfile } from '@/lib/translation-draft-model';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const res = await createOllamaFetch(5_000)(`${env.OLLAMA_BASE_URL}/api/tags`);
    if (!res.ok) {
      return NextResponse.json({ success: false, error: 'Failed to fetch from Ollama' }, { status: 503 });
    }
    const data = (await res.json()) as { models?: Array<{ name: string }> };
    const activeEmbeddingModel = env.OLLAMA_EMBED_MODEL.toLowerCase();
    const configuredChatModel = env.OLLAMA_CHAT_MODEL;
    const evaluationChatModel = getEvaluationChatModelName();
    const translationDraftModel = getTranslationDraftModelName();
    const translationDraftProfile = getTranslationDraftProfile(translationDraftModel);
    const installedModels =
      data.models
        ?.map((model) => model.name)
        .filter((name) => {
          const normalized = name.toLowerCase();
          return normalized !== activeEmbeddingModel && !normalized.includes('embedding');
        }) || [];
    const models = [...new Set([
      configuredChatModel,
      evaluationChatModel,
      translationDraftModel,
      ...installedModels,
    ].filter(Boolean))];

    return NextResponse.json({
      success: true,
      models,
      configuredChatModel,
      evaluationChatModel,
      translationDraftModel,
      translationDraftProfile,
    });
  } catch (error) {
    console.error('Ollama connection error:', error);
    return NextResponse.json({ success: false, error: 'Ollama is unreachable' }, { status: 503 });
  }
}
