import { env } from './env';

export type TranslationDraftProfile = 'default' | 'translategemma';

export function getTranslationDraftModelName(explicitModelName?: string | null): string {
  const explicit = explicitModelName?.trim();
  if (explicit) return explicit;

  const configured = env.TRANSLATION_DRAFT_MODEL?.trim();
  return configured || env.OLLAMA_CHAT_MODEL;
}

export function getTranslationDraftProfile(modelName: string): TranslationDraftProfile {
  const configured = env.TRANSLATION_DRAFT_PROFILE;
  if (configured === 'default' || configured === 'translategemma') {
    return configured;
  }

  return modelName.toLowerCase().startsWith('translategemma') ? 'translategemma' : 'default';
}

export function isDedicatedTranslationDraftModel(modelName: string): boolean {
  return modelName.trim() !== env.OLLAMA_CHAT_MODEL.trim();
}

