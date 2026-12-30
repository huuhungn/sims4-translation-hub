import { useState } from 'react';
import type {
  DictionaryIndexStatus,
  DictionaryResetScope,
  LoadDictionaryIndexStatus,
  LoadRagHealth,
  SetPromptsPageMessage,
} from './types';

export function useDictionaryReset({
  dictionaryIndex,
  loadDictionaryIndexStatus,
  loadRagHealth,
  setMessage,
}: {
  dictionaryIndex: DictionaryIndexStatus | null;
  loadDictionaryIndexStatus: LoadDictionaryIndexStatus;
  loadRagHealth: LoadRagHealth;
  setMessage: SetPromptsPageMessage;
}) {
  const [resettingDictionary, setResettingDictionary] = useState(false);
  const [resetDialogScope, setResetDialogScope] = useState<DictionaryResetScope | null>(null);
  const [resetConfirmationText, setResetConfirmationText] = useState('');

  const openDictionaryResetDialog = (scope: DictionaryResetScope) => {
    setResetConfirmationText('');
    setResetDialogScope(scope);
    setMessage(null);
  };

  const closeDictionaryResetDialog = () => {
    if (resettingDictionary) return;
    setResetDialogScope(null);
    setResetConfirmationText('');
  };

  const resetDictionaryVectorIndex = async (scope: DictionaryResetScope, confirmation: string) => {
    const expectedConfirmation = scope === 'all'
      ? 'RESET_DICTIONARY_VECTOR_INDEX'
      : (dictionaryIndex?.embeddingModel ?? '');
    if (confirmation !== expectedConfirmation) return;

    setResettingDictionary(true);
    setMessage(null);
    try {
      const response = await fetch('/api/dictionary/reference-reindex/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope,
          model: dictionaryIndex?.embeddingModel,
          confirmation,
        }),
      });
      const data = await response.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error?.message ?? 'Không đặt lại được dữ liệu vector từ điển.' });
        return;
      }

      setMessage({
        type: 'success',
        text: `Đã đặt lại vector từ điển: đã xóa ${Number(data.data?.embeddingsDeleted ?? 0).toLocaleString('vi-VN')} embedding, ${Number(data.data?.failuresDeleted ?? 0).toLocaleString('vi-VN')} lỗi, ${Number(data.data?.runsDeleted ?? 0).toLocaleString('vi-VN')} lượt chạy.`,
      });
      void loadDictionaryIndexStatus({ silent: true });
      void loadRagHealth({ silent: true });
      setResetDialogScope(null);
      setResetConfirmationText('');
    } catch {
      setMessage({ type: 'error', text: 'Không đặt lại được dữ liệu vector từ điển.' });
    } finally {
      setResettingDictionary(false);
    }
  };

  return {
    resettingDictionary,
    resetDialogScope,
    resetConfirmationText,
    setResetConfirmationText,
    openDictionaryResetDialog,
    closeDictionaryResetDialog,
    resetDictionaryVectorIndex,
  };
}
