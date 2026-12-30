import { useCallback, useEffect, useRef, useState } from 'react';
import {
  applyPromptToneStyle,
  DEFAULT_EVALUATION_PROMPT,
  DEFAULT_FALLBACK_PROMPT,
  PROMPT_RECOMMENDED_VERSION,
  PROMPT_TONE_STYLES,
  upgradeFallbackPromptToRecommendedV41,
} from '@/lib/prompt-defaults';
import { findPromptForModel } from './prompt-models';
import type {
  ChatProviderName,
  LoadRagHealth,
  OllamaModelsPayload,
  PromptTemplate,
  SetPromptsPageMessage,
} from './types';

export function usePromptEditor({
  loadRagHealth,
  setMessage,
}: {
  loadRagHealth: LoadRagHealth;
  setMessage: SetPromptsPageMessage;
}) {
  const [activeField, setActiveField] = useState<'evaluation' | 'fallback'>('fallback');
  const [prompts, setPrompts] = useState<PromptTemplate[]>([]);
  const [promptConfigLoaded, setPromptConfigLoaded] = useState(false);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [runtimeModelInfo, setRuntimeModelInfo] = useState<{
    configuredChatModel: string;
    evaluationChatModel: string;
    translationDraftModel: string;
    translationDraftProfile: string;
    chatProviderOrder: ChatProviderName[];
    activeChatProvider: ChatProviderName | null;
    runtimeChatModel: string;
    evaluationRuntimeModel: string;
    translationDraftRuntimeModel: string;
    ollamaChatModel: string;
    ollamaReachable: boolean;
    ollamaError: string | null;
  }>({
    configuredChatModel: '',
    evaluationChatModel: '',
    translationDraftModel: '',
    translationDraftProfile: 'auto',
    chatProviderOrder: ['ollama'],
    activeChatProvider: 'ollama',
    runtimeChatModel: '',
    evaluationRuntimeModel: '',
    translationDraftRuntimeModel: '',
    ollamaChatModel: '',
    ollamaReachable: false,
    ollamaError: null,
  });
  const [selectedModel, setSelectedModel] = useState<string>('');
  const [evalPrompt, setEvalPrompt] = useState('');
  const [fallbackPrompt, setFallbackPrompt] = useState('');
  const [saving, setSaving] = useState(false);
  const [copyingRuntimePrompt, setCopyingRuntimePrompt] = useState(false);
  const evaluationRef = useRef<HTMLTextAreaElement | null>(null);
  const fallbackRef = useRef<HTMLTextAreaElement | null>(null);

  const selectModel = (p: PromptTemplate) => {
    setSelectedModel(p.modelName);
    setEvalPrompt(p.evaluationPrompt);
    setFallbackPrompt(p.fallbackPrompt);
    setMessage(null);
  };

  const loadPromptForTargetModel = useCallback((modelName: string, promptRows = prompts) => {
    setSelectedModel(modelName);
    const existing = findPromptForModel(modelName, promptRows);
    if (existing) {
      setEvalPrompt(existing.evaluationPrompt);
      setFallbackPrompt(existing.fallbackPrompt);
      return;
    }
    setEvalPrompt(DEFAULT_EVALUATION_PROMPT);
    setFallbackPrompt(DEFAULT_FALLBACK_PROMPT);
  }, [prompts]);

  const refreshPrompts = useCallback(async () => {
    const response = await fetch('/api/prompts');
    const data = await response.json();
    if (data.success) {
      setPrompts(data.data);
    }
    return data;
  }, []);

  useEffect(() => {
    Promise.all([
      fetch('/api/prompts').then((res) => res.json()),
      fetch('/api/ollama/models').then((res) => res.json()),
    ])
      .then(([promptData, modelData]: [{ success: boolean; data?: PromptTemplate[] }, OllamaModelsPayload]) => {
        const loadedPrompts: PromptTemplate[] = promptData.success ? (promptData.data ?? []) : [];
        const loadedModels: string[] = modelData.success ? (modelData.models ?? []) : [];
        const configuredChatModel = modelData.configuredChatModel || '';
        const evaluationChatModel = modelData.evaluationChatModel || configuredChatModel;
        const translationDraftModel = modelData.translationDraftModel || configuredChatModel;
        const runtimeChatModel = modelData.runtimeChatModel || configuredChatModel;
        const evaluationRuntimeModel = modelData.evaluationRuntimeModel || runtimeChatModel;
        const translationDraftRuntimeModel = modelData.translationDraftRuntimeModel || runtimeChatModel;

        setPrompts(loadedPrompts);
        setRuntimeModelInfo({
          configuredChatModel,
          evaluationChatModel,
          translationDraftModel,
          translationDraftProfile: modelData.translationDraftProfile || 'auto',
          chatProviderOrder: modelData.chatProviderOrder ?? ['ollama'],
          activeChatProvider: modelData.activeChatProvider ?? 'ollama',
          runtimeChatModel,
          evaluationRuntimeModel,
          translationDraftRuntimeModel,
          ollamaChatModel: modelData.ollamaChatModel || configuredChatModel,
          ollamaReachable: modelData.ollamaReachable ?? false,
          ollamaError: modelData.ollamaError ?? null,
        });
        setAvailableModels([
          ...new Set([
            configuredChatModel,
            evaluationChatModel,
            translationDraftModel,
            runtimeChatModel,
            evaluationRuntimeModel,
            translationDraftRuntimeModel,
            ...loadedModels,
            ...loadedPrompts.map((prompt) => prompt.modelName),
          ].filter((model): model is string => typeof model === 'string' && model.length > 0)),
        ]);
        setPromptConfigLoaded(true);

        const initialModel = configuredChatModel || loadedModels[0] || '';
        setSelectedModel(initialModel);
        const existing = findPromptForModel(initialModel, loadedPrompts);
        if (existing) {
          setEvalPrompt(existing.evaluationPrompt);
          setFallbackPrompt(existing.fallbackPrompt);
        } else {
          setEvalPrompt(DEFAULT_EVALUATION_PROMPT);
          setFallbackPrompt(DEFAULT_FALLBACK_PROMPT);
        }
      })
      .catch(() => {
        setSelectedModel('');
        setEvalPrompt(DEFAULT_EVALUATION_PROMPT);
        setFallbackPrompt(DEFAULT_FALLBACK_PROMPT);
        setPromptConfigLoaded(true);
      });
  }, []);

  const handleSave = async () => {
    if (!selectedModel) {
      setMessage({ type: 'error', text: 'Cần nhập tên mô hình.' });
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/prompts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modelName: selectedModel,
          evaluationPrompt: evalPrompt,
          fallbackPrompt: fallbackPrompt,
        })
      });
      const data = await res.json();
      if (data.success) {
        setMessage({ type: 'success', text: 'Đã lưu prompt. Quy trình sẽ áp dụng thay đổi ngay.' });
        void refreshPrompts();
        void loadRagHealth({ silent: true });
      } else {
        setMessage({ type: 'error', text: data.error || 'Không lưu được.' });
      }
    } catch {
      setMessage({ type: 'error', text: 'Lỗi mạng.' });
    } finally {
      setSaving(false);
      setTimeout(() => setMessage(null), 5000);
    }
  };

  const resetToRecommendedPrompt = () => {
    setEvalPrompt(DEFAULT_EVALUATION_PROMPT);
    setFallbackPrompt(DEFAULT_FALLBACK_PROMPT);
    setMessage({ type: 'success', text: `Đã nạp bản đề xuất ${PROMPT_RECOMMENDED_VERSION}. Bấm Lưu cấu hình để áp dụng cho mô hình này.` });
  };

  const applyBalancedToneStyle = () => {
    setFallbackPrompt((current) => applyPromptToneStyle(current, 'balanced'));
    setMessage({ type: 'success', text: `Đã thêm giọng văn ${PROMPT_TONE_STYLES.balanced.label}. Bấm Lưu cấu hình để áp dụng cho mô hình này.` });
  };

  const applyRecommendedPromptVersion = async () => {
    if (!selectedModel) {
      setMessage({ type: 'error', text: 'Cần nhập tên mô hình trước khi áp dụng prompt đề xuất.' });
      return;
    }

    setSaving(true);
    try {
      const evaluationPromptToSave = evalPrompt.trim().length > 0 ? evalPrompt : DEFAULT_EVALUATION_PROMPT;
      const fallbackPromptToSave = upgradeFallbackPromptToRecommendedV41(fallbackPrompt);
      const res = await fetch('/api/prompts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modelName: selectedModel,
          evaluationPrompt: evaluationPromptToSave,
          fallbackPrompt: fallbackPromptToSave,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error || `Không áp dụng được bản đề xuất ${PROMPT_RECOMMENDED_VERSION}.` });
        return;
      }

      setEvalPrompt(evaluationPromptToSave);
      setFallbackPrompt(fallbackPromptToSave);
      await refreshPrompts();
      await loadRagHealth({ silent: true });
      setMessage({
        type: 'success',
        text: `Đã áp dụng bản đề xuất dự phòng ${PROMPT_RECOMMENDED_VERSION} và giữ nguyên prompt chấm điểm của mô hình này. Điểm hiện có có thể đã cũ; hãy chấm điểm lại trước khi tin vào phương án đề xuất hoặc tự động duyệt.`,
      });
    } catch {
      setMessage({ type: 'error', text: `Không áp dụng được bản đề xuất ${PROMPT_RECOMMENDED_VERSION}.` });
    } finally {
      setSaving(false);
      setTimeout(() => setMessage(null), 7000);
    }
  };

  const createRuntimePromptConfigFromAlias = async () => {
    const runtimeModel = runtimeModelInfo.configuredChatModel;
    const aliasPrompt = findPromptForModel(runtimeModel, prompts);
    if (!runtimeModel || !aliasPrompt || aliasPrompt.modelName === runtimeModel) {
      setMessage({ type: 'error', text: 'Không có prompt bí danh nào để sao chép sang mô hình đang chạy.' });
      return;
    }

    setCopyingRuntimePrompt(true);
    try {
      const res = await fetch('/api/prompts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modelName: runtimeModel,
          evaluationPrompt: aliasPrompt.evaluationPrompt,
          fallbackPrompt: aliasPrompt.fallbackPrompt,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error || `Không tạo được cấu hình prompt cho ${runtimeModel}.` });
        return;
      }

      const refreshed = await refreshPrompts();
      const refreshedPrompts: PromptTemplate[] = refreshed.success ? (refreshed.data ?? []) : [];
      loadPromptForTargetModel(runtimeModel, refreshedPrompts);
      await loadRagHealth({ silent: true });
      setMessage({
        type: 'success',
        text: `Đã tạo cấu hình prompt cho ${runtimeModel} từ ${aliasPrompt.modelName}. Prompt lúc chạy giờ khớp chính xác với mô hình.`,
      });
    } catch {
      setMessage({ type: 'error', text: `Không tạo được cấu hình prompt cho ${runtimeModel}.` });
    } finally {
      setCopyingRuntimePrompt(false);
      setTimeout(() => setMessage(null), 7000);
    }
  };

  const insertVariable = (variable: string) => {
    const targetField = activeField === 'evaluation' ? evaluationRef.current : fallbackRef.current;
    const currentValue = activeField === 'evaluation' ? evalPrompt : fallbackPrompt;
    const setter = activeField === 'evaluation' ? setEvalPrompt : setFallbackPrompt;

    if (!targetField) {
      setter((current) => `${current}${current.length > 0 ? '\n' : ''}${variable}`);
      return;
    }

    const start = targetField.selectionStart ?? currentValue.length;
    const end = targetField.selectionEnd ?? currentValue.length;
    const nextValue = `${currentValue.slice(0, start)}${variable}${currentValue.slice(end)}`;
    setter(nextValue);

    window.requestAnimationFrame(() => {
      const nextCaret = start + variable.length;
      targetField.focus();
      targetField.setSelectionRange(nextCaret, nextCaret);
    });
  };

  return {
    prompts,
    promptConfigLoaded,
    availableModels,
    runtimeModelInfo,
    selectedModel,
    evalPrompt,
    setEvalPrompt,
    fallbackPrompt,
    setFallbackPrompt,
    setActiveField,
    saving,
    copyingRuntimePrompt,
    evaluationRef,
    fallbackRef,
    selectModel,
    loadPromptForTargetModel,
    handleSave,
    resetToRecommendedPrompt,
    applyBalancedToneStyle,
    applyRecommendedPromptVersion,
    createRuntimePromptConfigFromAlias,
    insertVariable,
  };
}
