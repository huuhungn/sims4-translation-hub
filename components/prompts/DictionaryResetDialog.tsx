import { CheckCircle2, Clipboard } from 'lucide-react';
import type {
  DictionaryIndexFailureSummary,
  DictionaryIndexStatus,
  DictionaryResetAvailability,
  PromptsPageMessage,
} from '@/app/prompts/_lib/types';
import type { useDictionaryReset } from '@/app/prompts/_lib/useDictionaryReset';
import { WorkspaceConfirmDialog } from '@/components/workspace/WorkspaceConfirmDialog';
import { cn } from '@/lib/utils';

export function DictionaryResetDialog({
  dictionaryReset,
  dictionaryIndex,
  dictionaryFailureSummary,
  dictionaryResetAvailability,
  message,
}: {
  dictionaryReset: ReturnType<typeof useDictionaryReset>;
  dictionaryIndex: DictionaryIndexStatus | null;
  dictionaryFailureSummary: DictionaryIndexFailureSummary | null;
  dictionaryResetAvailability: DictionaryResetAvailability | null;
  message: PromptsPageMessage | null;
}) {
  const {
    resettingDictionary,
    resetDialogScope,
    resetConfirmationText,
    setResetConfirmationText,
    closeDictionaryResetDialog,
    resetDictionaryVectorIndex,
  } = dictionaryReset;
  const resetRequiredPhrase = resetDialogScope === 'all'
    ? 'RESET_DICTIONARY_VECTOR_INDEX'
    : (dictionaryIndex?.embeddingModel ?? '');
  const resetConfirmationMatches = Boolean(resetDialogScope && resetConfirmationText.trim() === resetRequiredPhrase);
  const resetDialogCopy = resetDialogScope === 'all'
    ? {
        title: 'Đặt lại toàn bộ vector từ điển',
        eyebrow: 'Xóa dữ liệu vector, không xóa các dòng từ điển gốc',
        description:
          'Dùng khi lược đồ embedding, phiên bản bộ làm sạch hoặc trạng thái hàng đợi/lượt chạy cần dựng lại sạch từ đầu.',
        confirmLabel: 'Đặt lại toàn bộ',
        scopeRows: [
          'Xóa mọi embedding tham khảo của từ điển.',
          'Xóa các lượt lập chỉ mục lại đã lưu và bản ghi lỗi theo từng nguồn.',
          'Dọn các tác vụ lập chỉ mục lại từ điển đang chờ, bị hoãn, đã hoàn tất và thất bại.',
          'Giữ nguyên các dòng từ điển gốc đã nhập và dữ liệu bản dịch.',
        ],
      }
    : {
        title: 'Đặt lại mô hình embedding hiện tại',
        eyebrow: dictionaryIndex?.embeddingModel ?? 'Mô hình hiện tại',
        description:
          'Dùng khi chỉ cần dựng lại kết quả của mô hình embedding hiện tại mà vẫn giữ nguyên lịch sử lượt chạy.',
        confirmLabel: 'Đặt lại mô hình',
        scopeRows: [
          `Xóa embedding của ${dictionaryIndex?.embeddingModel ?? 'mô hình đã chọn'}.`,
          'Xóa bản ghi lỗi của mô hình embedding đó.',
          'Giữ nguyên các lượt lập chỉ mục lại đã lưu và lịch sử hàng đợi.',
          'Giữ nguyên các dòng từ điển gốc đã nhập và dữ liệu bản dịch.',
        ],
      };
  const resetDialogBlocked = Boolean(dictionaryResetAvailability && !dictionaryResetAvailability.canReset);

  if (!resetDialogScope) return null;

  return (
    <WorkspaceConfirmDialog
      isOpen
      title={resetDialogCopy.title}
      description={resetDialogCopy.description}
      confirmLabel={resetDialogCopy.confirmLabel}
      confirming={resettingDictionary}
      confirmDisabled={resetDialogBlocked || !resetConfirmationMatches}
      error={message?.type === 'error' ? message.text : null}
      tone={resetDialogScope === 'all' ? 'danger' : 'warning'}
      onCancel={closeDictionaryResetDialog}
      onConfirm={() => void resetDictionaryVectorIndex(resetDialogScope, resetConfirmationText.trim())}
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-border bg-muted/60 px-4 py-3">
            <div className="text-[11px] font-black uppercase tracking-[0.14em] text-muted-foreground">Embedding</div>
            <div className="mt-1 text-lg font-black text-foreground">{Number(dictionaryIndex?.embeddingRows ?? 0).toLocaleString('vi-VN')}</div>
          </div>
          <div className="rounded-xl border border-border bg-muted/60 px-4 py-3">
            <div className="text-[11px] font-black uppercase tracking-[0.14em] text-muted-foreground">Lỗi</div>
            <div className="mt-1 text-lg font-black text-foreground">{Number(dictionaryFailureSummary?.totalFailures ?? 0).toLocaleString('vi-VN')}</div>
          </div>
          <div className="rounded-xl border border-border bg-muted/60 px-4 py-3">
            <div className="text-[11px] font-black uppercase tracking-[0.14em] text-muted-foreground">Hàng đợi</div>
            <div className="mt-1 text-lg font-black text-foreground">
              {Number(dictionaryResetAvailability?.activeJobs ?? 0).toLocaleString('vi-VN')} đang chạy / {Number(dictionaryResetAvailability?.queuedJobs ?? 0).toLocaleString('vi-VN')} đang chờ
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-muted/40 px-4 py-3">
          <div className="text-[11px] font-black uppercase tracking-[0.16em] text-muted-foreground">{resetDialogCopy.eyebrow}</div>
          <div className="mt-3 grid gap-2 text-sm font-semibold leading-6 text-foreground sm:grid-cols-2">
            {resetDialogCopy.scopeRows.map((row) => (
              <div key={row} className="flex gap-2">
                <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-emerald-600" />
                <span>{row}</span>
              </div>
            ))}
          </div>
        </div>

        {resetDialogBlocked ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold leading-6 text-amber-900">
            <div className="font-black">Chưa thể đặt lại cho đến khi hàng đợi từ điển rảnh.</div>
            <div className="mt-1 space-y-1 text-xs">
              {(dictionaryResetAvailability?.blockers ?? []).map((blocker) => (
                <div key={blocker}>{blocker}</div>
              ))}
            </div>
          </div>
        ) : null}

        <div>
          <label htmlFor="dictionary-reset-confirmation" className="text-sm font-black text-foreground">
            Nhập cụm xác nhận này
          </label>
          <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-border bg-background px-3 py-2">
            <span className="min-w-0 break-all font-mono text-sm font-bold text-foreground">{resetRequiredPhrase}</span>
            <button
              type="button"
              onClick={() => {
                setResetConfirmationText(resetRequiredPhrase);
                document.getElementById('dictionary-reset-confirmation')?.focus();
              }}
              disabled={resettingDictionary || resetDialogBlocked || !resetRequiredPhrase}
              className="inline-flex min-h-9 shrink-0 cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-1 text-xs font-bold text-foreground transition hover:border-ring/40 hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Clipboard className="h-3.5 w-3.5" />
              Điền cụm xác nhận
            </button>
          </div>
          <input
            id="dictionary-reset-confirmation"
            value={resetConfirmationText}
            onChange={(event) => setResetConfirmationText(event.target.value)}
            disabled={resettingDictionary || resetDialogBlocked}
            autoComplete="off"
            spellCheck={false}
            className={cn(
              'mt-3 w-full rounded-xl border bg-background px-4 py-3 font-mono text-sm font-semibold text-foreground outline-none transition focus:border-ring focus:ring-4 focus:ring-ring/15 disabled:cursor-not-allowed disabled:opacity-60',
              resetConfirmationText.length > 0 && !resetConfirmationMatches ? 'border-rose-300' : 'border-border'
            )}
            placeholder={resetDialogScope === 'all' ? 'RESET_DICTIONARY_VECTOR_INDEX' : dictionaryIndex?.embeddingModel}
          />
          {resetConfirmationText.length > 0 && !resetConfirmationMatches ? (
            <div className="mt-2 text-xs font-semibold text-rose-700">Cụm xác nhận chưa khớp chính xác.</div>
          ) : null}
        </div>
      </div>
    </WorkspaceConfirmDialog>
  );
}
