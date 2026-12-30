import type { ChatProviderName, PromptTemplate } from './types';

export function findPromptForModel(modelName: string, promptRows: PromptTemplate[]): PromptTemplate | null {
  const exact = promptRows.find((prompt) => prompt.modelName === modelName);
  if (exact) return exact;

  const [base, tag] = modelName.split(':', 2);
  if (base && tag && tag !== 'latest') {
    return promptRows.find((prompt) => prompt.modelName === `${base}:latest`) ?? null;
  }

  return null;
}

export function formatChatProviderName(provider: ChatProviderName | null | undefined): string {
  if (provider === '9router') return '9Router';
  if (provider === 'openmodel') return 'OpenModel';
  if (provider === 'ollama') return 'Ollama';
  return 'Không rõ';
}

export function formatChatProviderOrder(providerOrder: ChatProviderName[] | undefined): string {
  const labels = (providerOrder ?? []).map(formatChatProviderName).filter((label) => label !== 'Không rõ');
  return labels.length > 0 ? labels.join(' -> ') : 'Không rõ';
}
