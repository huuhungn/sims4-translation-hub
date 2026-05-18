import { env } from './env';

export function getEvaluationChatModelName(): string {
  const configured = env.EVALUATION_CHAT_MODEL?.trim();
  return configured || env.OLLAMA_CHAT_MODEL;
}

export function isDedicatedEvaluationChatModel(): boolean {
  return getEvaluationChatModelName() !== env.OLLAMA_CHAT_MODEL;
}
