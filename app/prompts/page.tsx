'use client';

import { useState } from 'react';
import { AlertCircle, Save, Server } from 'lucide-react';
import { AdminInfoCallout } from '@/components/admin/AdminInfoCallout';
import { ContextPreviewPanel } from '@/components/prompts/ContextPreviewPanel';
import { DictionaryIndexPanel } from '@/components/prompts/DictionaryIndexPanel';
import { DictionaryResetDialog } from '@/components/prompts/DictionaryResetDialog';
import { PromptEditorPanel } from '@/components/prompts/PromptEditorPanel';
import { PromptHealthPanel } from '@/components/prompts/PromptHealthPanel';
import { PromptTextFields } from '@/components/prompts/PromptTextFields';
import { PROMPT_RECOMMENDED_VERSION } from '@/lib/prompt-defaults';
import { cn } from '@/lib/utils';
import { buildDictionaryIndexView } from './_lib/dictionary-index-view';
import { formatChatProviderName } from './_lib/prompt-models';
import type { PromptsPageMessage } from './_lib/types';
import { useContextPreview } from './_lib/useContextPreview';
import { useDictionaryIndex } from './_lib/useDictionaryIndex';
import { useDictionaryReset } from './_lib/useDictionaryReset';
import { usePromptEditor } from './_lib/usePromptEditor';

export default function PromptsPage() {
  const [message, setMessage] = useState<PromptsPageMessage | null>(null);

  const dictionary = useDictionaryIndex(setMessage);
  const { dictionaryIndex, ragHealthLoading, loadDictionaryIndexStatus, loadRagHealth } = dictionary;
  const promptEditor = usePromptEditor({ loadRagHealth, setMessage });
  const { runtimeModelInfo, saving, handleSave } = promptEditor;
  const { contextPreview, previewLoading, loadContextPreview } = useContextPreview(setMessage);
  const dictionaryReset = useDictionaryReset({
    dictionaryIndex,
    loadDictionaryIndexStatus,
    loadRagHealth,
    setMessage,
  });
  const dictionaryView = buildDictionaryIndexView({ ...dictionary, previewLoading });

  const activeChatProviderLabel = formatChatProviderName(runtimeModelInfo.activeChatProvider);

  return (
    <div className="p-10 max-w-6xl mx-auto space-y-8 relative z-10">
      <DictionaryResetDialog
        dictionaryReset={dictionaryReset}
        dictionaryIndex={dictionaryIndex}
        dictionaryFailureSummary={dictionaryView.dictionaryFailureSummary}
        dictionaryResetAvailability={dictionaryView.dictionaryResetAvailability}
        message={message}
      />
      <header className="border-b border-border pb-6 flex justify-between items-end">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-foreground">Thiết kế prompt</h1>
          <p className="text-muted-foreground mt-2 text-sm max-w-xl font-medium">Tinh chỉnh logic chấm điểm và ràng buộc dự phòng ngay khi đang chạy, không cần triển khai lại worker.</p>
        </div>
        <div
          className="hidden max-w-sm items-center gap-2 rounded-lg border border-badge-blue-border bg-badge-blue px-3 py-1.5 text-sm font-semibold text-badge-blue-foreground shadow-sm sm:flex"
          title={`${activeChatProviderLabel}: ${runtimeModelInfo.runtimeChatModel}`}
        >
          <Server className="w-4 h-4" />
          Chat: {activeChatProviderLabel}
        </div>
      </header>

      <details className="rounded-2xl border border-badge-blue-border bg-badge-blue p-5 text-sm text-badge-blue-foreground shadow-sm">
        <summary className="flex cursor-pointer items-center gap-3 font-bold outline-none transition hover:text-badge-blue-foreground/80 focus-visible:ring-4 focus-visible:ring-ring/15">
          <AlertCircle className="h-5 w-5 text-badge-blue-foreground/70" />
          Tra cứu biến prompt
          <span className="text-xs font-semibold text-badge-blue-foreground/70">Mở khi sửa token ngữ cảnh trong prompt</span>
        </summary>
        <p className="mt-3 pl-8 text-badge-blue-foreground/90 opacity-90">Bản đề xuất {PROMPT_RECOMMENDED_VERSION} tách các mức tin cậy: <code className="bg-badge-blue-foreground/10 px-1.5 py-0.5 rounded border border-badge-blue-border/50">{"{approvedMemory}"}</code> là bộ nhớ tiếng Việt đã duyệt, độ tin cậy cao, <code className="bg-badge-blue-foreground/10 px-1.5 py-0.5 rounded border border-badge-blue-border/50">{"{crossLocaleExactReferences}"}</code> là giọng văn/ngữ cảnh chỉ để tham khảo từ các ngôn ngữ khác của cùng instance, <code className="bg-badge-blue-foreground/10 px-1.5 py-0.5 rounded border border-badge-blue-border/50">{"{dictionaryContext}"}</code> là ngữ cảnh ngữ nghĩa từ Dictionary Explorer, <code className="bg-badge-blue-foreground/10 px-1.5 py-0.5 rounded border border-badge-blue-border/50">{"{qualityHintsText}"}</code> đưa gợi ý của bộ chấm/người soát vào khi dịch bằng AI, và <code className="bg-badge-blue-foreground/10 px-1.5 py-0.5 rounded border border-badge-blue-border/50">{"{candidateMemory}"}</code> là ngữ cảnh tải lên/lịch sử chưa duyệt. Các biến cũ <code className="bg-badge-blue-foreground/10 px-1.5 py-0.5 rounded border border-badge-blue-border/50">{"{context}"}</code> và <code className="bg-badge-blue-foreground/10 px-1.5 py-0.5 rounded border border-badge-blue-border/50">{"{contextText}"}</code> vẫn dùng được.</p>
      </details>

      <div className="bg-card p-8 rounded-3xl border border-border shadow-sm space-y-8">
        <div className="flex flex-col gap-2 border-b border-border pb-5">
          <div className="text-xs font-black uppercase tracking-[0.18em] text-muted-foreground">Cấu hình prompt</div>
          <div className="text-sm font-semibold text-muted-foreground">
            Cấu hình mô hình, biến prompt và xem trước ngữ cảnh. Các thao tác vector từ điển được gom riêng ở bên dưới.
          </div>
        </div>

        <AdminInfoCallout title="Thứ tự ngữ cảnh AI" tone="slate">
          Không gian dịch và prompt dùng các mức tin cậy theo thứ tự: thuật ngữ khóa, bộ nhớ ngữ nghĩa đã duyệt, tham khảo khớp chính xác, ngữ cảnh vector từ điển, rồi đến ngữ cảnh phương án/lịch sử. Từ điển/ngôn ngữ khác và bản tải lên chưa duyệt chỉ để tham khảo; tự động duyệt tin cậy cần bằng chứng mạnh từ bộ nhớ đã duyệt.
        </AdminInfoCallout>

        <PromptEditorPanel
          promptEditor={promptEditor}
          previewLoading={previewLoading}
          ragHealthLoading={ragHealthLoading}
          loadContextPreview={loadContextPreview}
        />

        <DictionaryIndexPanel
          dictionary={dictionary}
          dictionaryView={dictionaryView}
          dictionaryReset={dictionaryReset}
          setMessage={setMessage}
        />

        <PromptHealthPanel promptEditor={promptEditor} preflight={dictionaryView.preflight} />

        <PromptTextFields promptEditor={promptEditor} />

        <ContextPreviewPanel contextPreview={contextPreview} />

        <div className="flex items-center justify-between pt-6 border-t border-border">
          <div className="h-6">
            {message && (
              <span className={cn("text-sm font-bold px-4 py-2 rounded-lg",
                message.type === 'success' ? 'bg-emerald-50 text-emerald-600 border border-emerald-100' : 'bg-rose-50 text-rose-600 border border-rose-100'
              )}>
                {message.text}
              </span>
            )}
          </div>
          <button
            onClick={handleSave}
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-xl bg-primary px-8 py-3.5 text-sm font-bold text-primary-foreground shadow-[0_2px_15px_rgb(var(--primary)/0.24)] transition-all duration-200 hover:-translate-y-0.5 hover:bg-primary/90 disabled:opacity-50"
          >
            <Save className="h-4 w-4" /> {saving ? 'Đang lưu…' : 'Lưu cấu hình'}
          </button>
        </div>
      </div>
    </div>
  );
}
