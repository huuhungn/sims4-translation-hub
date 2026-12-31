import { Cpu, Eye, Loader2, RotateCcw, Save } from 'lucide-react';
import { findPromptForModel, formatChatProviderName, formatChatProviderOrder } from '@/app/prompts/_lib/prompt-models';
import type { usePromptEditor } from '@/app/prompts/_lib/usePromptEditor';
import { actionButtonClass } from '@/components/prompts/tone-classes';
import { PROMPT_RECOMMENDED_VERSION } from '@/lib/prompt-defaults';
import { cn } from '@/lib/utils';

export function PromptEditorPanel({
  promptEditor,
  previewLoading,
  ragHealthLoading,
  loadContextPreview,
}: {
  promptEditor: ReturnType<typeof usePromptEditor>;
  previewLoading: boolean;
  ragHealthLoading: boolean;
  loadContextPreview: () => Promise<void>;
}) {
  const {
    prompts,
    availableModels,
    runtimeModelInfo,
    selectedModel,
    saving,
    copyingRuntimePrompt,
    selectModel,
    loadPromptForTargetModel,
    resetToRecommendedPrompt,
    applyRecommendedPromptVersion,
    createRuntimePromptConfigFromAlias,
    insertVariable,
  } = promptEditor;
  const promptVariables = [
    '{englishText}',
    '{sourceMeta}',
    '{formatRules}',
    '{glossaryText}',
    '{approvedMemory}',
    '{crossLocaleExactReferences}',
    '{dictionaryContext}',
    '{qualityHintsText}',
    '{candidateMemory}',
    '{pronounContext}',
    '{gameKnowledgeContext}',
    '{context}',
    '{contextText}',
    '{format_instructions}',
  ];

  const runtimePromptConfig = prompts.find((prompt) => prompt.modelName === runtimeModelInfo.configuredChatModel) ?? null;
  const runtimePromptAlias = runtimePromptConfig ? null : findPromptForModel(runtimeModelInfo.configuredChatModel, prompts);
  const selectedPromptConfig = prompts.find((prompt) => prompt.modelName === selectedModel) ?? null;
  const selectedPromptAlias = selectedPromptConfig ? null : findPromptForModel(selectedModel, prompts);
  const translateGemmaInstalled = availableModels.some((model) => model.toLowerCase().startsWith('translategemma'));
  const draftUsesTranslateGemma = runtimeModelInfo.translationDraftModel.toLowerCase().startsWith('translategemma');
  const activeChatProviderLabel = formatChatProviderName(runtimeModelInfo.activeChatProvider);
  const chatProviderOrderText = formatChatProviderOrder(runtimeModelInfo.chatProviderOrder);
  const modelRoleCards = [
    {
      label: 'Mô hình chat đang chạy',
      provider: activeChatProviderLabel,
      model: runtimeModelInfo.runtimeChatModel,
      detail: `Thứ tự nhà cung cấp: ${chatProviderOrderText}. Khóa tra cứu prompt vẫn là ${runtimeModelInfo.configuredChatModel}.`,
      tone: 'blue' as const,
    },
    {
      label: 'Chấm điểm',
      provider: activeChatProviderLabel,
      model: runtimeModelInfo.evaluationRuntimeModel,
      detail: `Mô hình chấm điểm chất lượng. Khóa prompt chấm điểm/dự phòng: ${runtimeModelInfo.evaluationChatModel}.`,
      tone: 'emerald' as const,
    },
    {
      label: 'Bản nháp mặc định',
      provider: activeChatProviderLabel,
      model: runtimeModelInfo.translationDraftRuntimeModel,
      detail: draftUsesTranslateGemma
        ? `Bản nháp dịch bằng AI dùng cấu hình ${runtimeModelInfo.translationDraftProfile}. Khóa prompt bản nháp: ${runtimeModelInfo.translationDraftModel}.`
        : `Bản nháp dịch bằng AI dùng luồng prompt RAG thông thường. Khóa prompt bản nháp/dự phòng: ${runtimeModelInfo.translationDraftModel}.`,
      tone: draftUsesTranslateGemma ? 'amber' as const : 'slate' as const,
    },
    {
      label: 'Ollama dự phòng/RAG',
      provider: runtimeModelInfo.ollamaReachable ? 'Ollama sẵn sàng' : 'Ollama có cảnh báo',
      model: runtimeModelInfo.ollamaChatModel,
      detail: runtimeModelInfo.ollamaReachable
        ? 'Chat dự phòng cục bộ và khóa lưu prompt. Embedding/rerank của RAG vẫn chạy trên Ollama.'
        : `Không truy cập được tag dự phòng/RAG cục bộ từ route này${runtimeModelInfo.ollamaError ? `: ${runtimeModelInfo.ollamaError}` : '.'}`,
      tone: runtimeModelInfo.ollamaReachable ? 'slate' as const : 'amber' as const,
    },
    {
      label: 'TranslateGemma',
      provider: draftUsesTranslateGemma ? 'Nhà cung cấp bản nháp' : 'Tùy chọn',
      model: translateGemmaInstalled ? 'translategemma:12b' : 'chưa cài',
      detail: draftUsesTranslateGemma
        ? 'Đang bật làm bộ tạo bản nháp mặc định.'
        : 'Đã cài/sẵn có, chỉ dùng làm bộ tạo phương án khi bật thủ công.',
      tone: draftUsesTranslateGemma ? 'amber' as const : 'slate' as const,
    },
  ];

  return (
    <>
      <div className="rounded-2xl border border-border bg-muted/80 p-5">
        <div className="text-xs font-bold uppercase tracking-[0.18em] text-muted-foreground">Biến prompt có thể chèn</div>
        <div className="mt-3 flex flex-wrap gap-2">
          {promptVariables.map((variable) => (
            <button
              key={variable}
              type="button"
              onClick={() => insertVariable(variable)}
              className="inline-flex items-center rounded-full border border-blue-200 bg-card px-3 py-1.5 text-xs font-bold tracking-wide text-blue-700 transition-all duration-200 hover:-translate-y-0.5 hover:border-blue-300 hover:bg-blue-50"
            >
              {variable}
            </button>
          ))}
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          Biến được chèn vào ô văn bản đang chọn, hoặc nối vào cuối prompt đang mở nếu không có con trỏ.
        </p>
      </div>

      <div className="rounded-2xl border border-border bg-card p-5">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2 text-sm font-black uppercase tracking-widest text-foreground">
            <Cpu className="h-4 w-4 text-muted-foreground" /> Vai trò mô hình lúc chạy
          </div>
          <p className="text-xs font-semibold leading-5 text-muted-foreground">
            Đây là cài đặt lúc chạy lấy từ biến môi trường/cấu hình. Sửa cấu hình prompt không đổi mô hình hay nhà cung cấp đang dùng.
          </p>
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-5">
          {modelRoleCards.map((role) => (
            <div
              key={role.label}
              className={cn(
                'rounded-xl border bg-muted/60 p-4',
                role.tone === 'blue' && 'border-blue-200 bg-blue-50/70',
                role.tone === 'emerald' && 'border-emerald-200 bg-emerald-50/70',
                role.tone === 'amber' && 'border-amber-200 bg-amber-50/70'
              )}
            >
              <div className="text-[10px] font-black uppercase tracking-[0.18em] text-muted-foreground">{role.label}</div>
              <div className="mt-2 text-[10px] font-black uppercase tracking-[0.16em] text-muted-foreground">{role.provider}</div>
              <div className="mt-2 break-all font-mono text-sm font-black text-foreground">{role.model}</div>
              <div className="mt-2 text-xs font-semibold leading-5 text-muted-foreground">{role.detail}</div>
            </div>
          ))}
        </div>
      </div>

      <div>
        <label htmlFor="prompt-model" className="flex items-center gap-2 text-sm font-bold text-foreground mb-3 uppercase tracking-widest">
          <Cpu className="w-4 h-4 text-muted-foreground" /> Cấu hình prompt đang sửa
        </label>
        <p className="mb-3 text-xs font-semibold leading-5 text-muted-foreground">
          Chọn mô hình có prompt bạn muốn sửa. Đây là nơi lưu prompt, không phải chỗ đổi mô hình lúc chạy.
        </p>
        <div className="flex flex-col gap-4 xl:flex-row xl:items-start">
          <select
            id="prompt-model"
            value={selectedModel}
            onChange={(e) => {
              loadPromptForTargetModel(e.target.value);
            }}
            className="flex-1 rounded-xl border-border shadow-sm focus:border-blue-500 focus:ring-blue-500 text-base p-3.5 font-mono bg-muted font-semibold text-foreground cursor-pointer appearance-none"
            style={{ backgroundImage: `url("data:image/svg+xml,%3csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 20 20'%3e%3cpath stroke='%236b7280' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.5' d='M6 8l4 4 4-4'/%3e%3c/svg%3e")`, backgroundPosition: 'right 0.5rem center', backgroundRepeat: 'no-repeat', backgroundSize: '1.5em 1.5em', paddingRight: '2.5rem' }}
          >
            <option value="" disabled>Chọn mô hình prompt…</option>
            {selectedModel && !availableModels.includes(selectedModel) ? (
              <option value={selectedModel}>{selectedModel}</option>
            ) : null}
            {availableModels.map(model => (
              <option key={model} value={model}>{model}</option>
            ))}
          </select>

          <div className="flex min-w-0 flex-wrap items-center gap-2 xl:max-w-[48%]">
            <span className="mr-2 text-xs font-bold uppercase tracking-widest text-muted-foreground">Cấu hình prompt trong DB:</span>
            {prompts.map(p => (
              <button
                key={p.id}
                onClick={() => selectModel(p)}
                className={cn("px-4 py-3 border rounded-xl text-xs font-bold transition-colors shadow-sm text-left",
                  selectedModel === p.modelName ? "bg-secondary text-foreground border-foreground/30" : "bg-card text-muted-foreground hover:bg-muted border-border"
                )}
              >
                <span className="font-mono">{p.modelName}</span>
                {runtimePromptAlias?.modelName === p.modelName ? (
                  <span className="ml-2 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-black uppercase tracking-widest text-amber-800">
                    bí danh của {runtimeModelInfo.configuredChatModel}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        </div>
        {selectedPromptAlias ? (
          <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-900">
            Đang sửa <span className="font-mono">{selectedModel}</span> bằng bí danh prompt đã lưu{' '}
            <span className="font-mono">{selectedPromptAlias.modelName}</span>. Lúc chạy đã dùng bí danh này.
          </div>
        ) : null}
        {runtimePromptAlias ? (
          <div className="mt-3 flex flex-col gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs font-semibold leading-5 text-blue-900 sm:flex-row sm:items-center sm:justify-between">
            <div>
              Khóa prompt <span className="font-mono">{runtimeModelInfo.configuredChatModel}</span> đang đọc bí danh prompt{' '}
              <span className="font-mono">{runtimePromptAlias.modelName}</span>.
            </div>
            <button
              type="button"
              onClick={() => void createRuntimePromptConfigFromAlias()}
              disabled={copyingRuntimePrompt}
              className="inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border border-blue-300 bg-card px-3 py-1.5 text-xs font-black uppercase tracking-widest text-blue-800 transition hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {copyingRuntimePrompt ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              Tạo cấu hình riêng cho {runtimeModelInfo.configuredChatModel}
            </button>
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-muted/70 p-4">
        <button
          type="button"
          onClick={resetToRecommendedPrompt}
          className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-xs font-bold uppercase tracking-widest text-foreground shadow-sm transition hover:bg-muted"
        >
          <RotateCcw className="h-4 w-4" />
          Đặt lại về bản đề xuất {PROMPT_RECOMMENDED_VERSION}
        </button>
        <button
          type="button"
          onClick={() => void applyRecommendedPromptVersion()}
          disabled={saving || !selectedModel}
          className={actionButtonClass('emerald')}
          title={`Lưu bản đề xuất dự phòng ${PROMPT_RECOMMENDED_VERSION} cho mô hình đã chọn và giữ nguyên prompt chấm điểm của nó.`}
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          Áp dụng bản đề xuất {PROMPT_RECOMMENDED_VERSION}
        </button>
        <button
          type="button"
          onClick={loadContextPreview}
          disabled={previewLoading || ragHealthLoading}
          title={
            ragHealthLoading
              ? 'Kiểm tra trước đang chạy. Chờ xong rồi mới tải bản xem trước ngữ cảnh.'
              : 'Tải bản xem trước mẫu của gói ngữ cảnh AI.'
          }
          className="inline-flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs font-bold uppercase tracking-widest text-blue-700 shadow-sm transition hover:bg-blue-100 disabled:opacity-60"
        >
          <Eye className="h-4 w-4" />
          {previewLoading ? 'Đang tải bản xem trước…' : 'Xem trước ngữ cảnh'}
        </button>
        <span className="text-xs font-medium text-muted-foreground">
          Đặt lại chỉ đổi văn bản trong khung soạn thảo. Prompt đã lưu không bị ghi đè cho đến khi bạn lưu cấu hình.
        </span>
      </div>

    </>
  );
}
