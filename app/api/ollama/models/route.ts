import { NextResponse } from 'next/server';
import { env } from '@/lib/env';
import {
  createOllamaFetch,
  getConfiguredChatProviderOrder,
  getConfiguredChatRuntimeModelName,
  getConfiguredEvaluationChatModelName,
} from '@/services/ollama.service';
import { getEvaluationChatModelName } from '@/lib/evaluation-model';
import { getTranslationDraftModelName, getTranslationDraftProfile } from '@/lib/translation-draft-model';

export const dynamic = 'force-dynamic';

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

export async function GET() {
  const activeEmbeddingModel = env.OLLAMA_EMBED_MODEL.toLowerCase();
  const configuredChatModel = env.OLLAMA_CHAT_MODEL;
  const evaluationChatModel = getEvaluationChatModelName();
  const translationDraftModel = getTranslationDraftModelName();
  const translationDraftProfile = getTranslationDraftProfile(translationDraftModel);
  const providerOrder = getConfiguredChatProviderOrder();
  const activeChatProvider = providerOrder[0] ?? 'ollama';
  const runtimeChatModel = getConfiguredChatRuntimeModelName(configuredChatModel);
  const evaluationRuntimeModel = getConfiguredEvaluationChatModelName();
  const translationDraftRuntimeModel = getConfiguredChatRuntimeModelName(translationDraftModel);

  let ollamaReachable = false;
  let ollamaError: string | null = null;
  let installedModels: string[] = [];

  try {
    const res = await createOllamaFetch(5_000)(`${env.OLLAMA_BASE_URL}/api/tags`);
    if (!res.ok) {
      ollamaError = `Failed to fetch from Ollama (${res.status})`;
    } else {
      ollamaReachable = true;
      const data = (await res.json()) as { models?: Array<{ name: string }> };
      installedModels =
        data.models
          ?.map((model) => model.name)
          .filter((name) => {
            const normalized = name.toLowerCase();
            return normalized !== activeEmbeddingModel && !normalized.includes('embedding');
          }) || [];
    }
  } catch (error) {
    console.error('Ollama connection error:', error);
    ollamaError = getErrorMessage(error);
  }

  const models = [...new Set([
    configuredChatModel,
    evaluationChatModel,
    translationDraftModel,
    runtimeChatModel,
    evaluationRuntimeModel,
    translationDraftRuntimeModel,
    ...installedModels,
  ].filter(Boolean))];

  return NextResponse.json({
    success: true,
    models,
    configuredChatModel,
    evaluationChatModel,
    translationDraftModel,
    translationDraftProfile,
    chatProviderOrder: providerOrder,
    activeChatProvider,
    runtimeChatModel,
    evaluationRuntimeModel,
    translationDraftRuntimeModel,
    ollamaChatModel: configuredChatModel,
    ollamaReachable,
    ollamaError,
  });
}
