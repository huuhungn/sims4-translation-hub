import { useState } from 'react';
import type { ContextPreview, SetPromptsPageMessage } from './types';

export function useContextPreview(setMessage: SetPromptsPageMessage) {
  const [previewLoading, setPreviewLoading] = useState(false);
  const [contextPreview, setContextPreview] = useState<ContextPreview | null>(null);

  const loadContextPreview = async () => {
    setPreviewLoading(true);
    try {
      const response = await fetch('/api/ai/context-preview');
      const data = await response.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error?.message ?? 'Không tải được bản xem trước ngữ cảnh.' });
        return;
      }

      setContextPreview(data.data);
    } catch {
      setMessage({ type: 'error', text: 'Không tải được bản xem trước ngữ cảnh.' });
    } finally {
      setPreviewLoading(false);
    }
  };

  return { contextPreview, previewLoading, loadContextPreview };
}
