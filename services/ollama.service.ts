// Facade: the implementation lives in services/llm/. Importers keep this path.
export {
  type LocalAiPriority,
  runWithLocalAiPriority,
  getLocalAiPriority,
} from '@/services/llm/local-ai-priority';
export {
  getOllamaChatSlotSnapshot,
  getOpenModelChatSlotSnapshot,
  getNineRouterChatSlotSnapshot,
  getOllamaRagSlotSnapshot,
  getAiJobOllamaChatQueueTimeoutMs,
  getAiJobLlmTimeoutMs,
  runWithOllamaChatSlot,
  runWithOpenModelChatSlot,
  runWithNineRouterChatSlot,
  runWithOllamaRagSlot,
} from '@/services/llm/slot-pool';
export {
  type ChatProviderName,
  type RuntimeChatProviderOverride,
  getRuntimeChatProviderOverridePath,
  readRuntimeChatProviderOverride,
  writeRuntimeChatProviderOverride,
  getConfiguredChatProviderOrder,
  getConfiguredChatRuntimeModelName,
  getOpenModelBaseUrl,
  getNineRouterBaseUrl,
  createOllamaFetch,
} from '@/services/llm/provider-config';
export {
  LOCAL_MODEL_NOT_CONFIGURED_MESSAGE,
  verifyModelExists,
  invokeOllamaChatText,
  invokeOpenModelChatText,
  invokeNineRouterChatText,
  type ConfiguredChatInput,
  type ConfiguredChatTextResult,
  invokeConfiguredChatText,
  invokeConfiguredChatTextWithProvider,
  type ConfiguredChatSlotOptions,
  invokeConfiguredChatTextWithSlot,
  invokeConfiguredChatTextWithSlotResult,
  getConfiguredEvaluationChatModelName,
} from '@/services/llm/chat-invoke';
export {
  type CrossEncoderRerankResult,
  getRerankVectorCacheStats,
  rerankWithCrossEncoder,
} from '@/services/llm/rerank';
