import { z } from 'zod';
import { ok, fail, parseJson } from '@/app/api/_lib/api-response';
import { env } from '@/lib/env';
import { AppError } from '@/lib/errors';
import {
  getConfiguredChatProviderOrder,
  getConfiguredChatRuntimeModelName,
  getRuntimeChatProviderOverridePath,
  readRuntimeChatProviderOverride,
  writeRuntimeChatProviderOverride,
} from '@/services/ollama.service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const chatProviderSchema = z.object({
  provider: z.enum(['9router', 'openmodel', 'ollama']),
});

function buildChatProviderStatus() {
  const providerOrder = getConfiguredChatProviderOrder();
  const runtimeOverride = readRuntimeChatProviderOverride();
  const activeProvider = providerOrder[0] ?? 'ollama';

  return {
    activeProvider,
    providerOrder,
    runtimeChatModel: getConfiguredChatRuntimeModelName(env.OLLAMA_CHAT_MODEL),
    ollamaModel: env.OLLAMA_CHAT_MODEL,
    nineRouterConfigured: env.NINEROUTER_API_KEY.trim().length > 0,
    nineRouterModel: env.NINEROUTER_CHAT_MODEL,
    openModelConfigured: env.OPENMODEL_API_KEY.trim().length > 0,
    openModelModel: env.OPENMODEL_CHAT_MODEL,
    overridePath: getRuntimeChatProviderOverridePath(),
    runtimeOverride,
  };
}

export async function GET() {
  try {
    return ok(buildChatProviderStatus());
  } catch (error) {
    return fail(error);
  }
}

export async function POST(request: Request) {
  try {
    const body = await parseJson(request, chatProviderSchema);
    if (body.provider === '9router' && !env.NINEROUTER_API_KEY.trim()) {
      throw new AppError('9Router API key is not configured.', 400, 'NINEROUTER_NOT_CONFIGURED');
    }
    if (body.provider === 'openmodel' && !env.OPENMODEL_API_KEY.trim()) {
      throw new AppError('OpenModel API key is not configured.', 400, 'OPENMODEL_NOT_CONFIGURED');
    }

    writeRuntimeChatProviderOverride(body.provider);
    return ok(buildChatProviderStatus());
  } catch (error) {
    return fail(error);
  }
}
