import { Loader2, Trash2 } from 'lucide-react';
import type { DictionaryIndexStatus, DictionaryResetAvailability } from '@/app/prompts/_lib/types';
import type { useDictionaryReset } from '@/app/prompts/_lib/useDictionaryReset';
import { actionButtonClass } from '@/components/prompts/tone-classes';

export function DictionaryDangerZone({
  dictionaryReset,
  dictionaryIndex,
  dictionaryResetAvailability,
}: {
  dictionaryReset: ReturnType<typeof useDictionaryReset>;
  dictionaryIndex: DictionaryIndexStatus | null;
  dictionaryResetAvailability: DictionaryResetAvailability | null;
}) {
  const { resettingDictionary, openDictionaryResetDialog } = dictionaryReset;

  return (
    <div className="rounded-2xl border border-rose-200/70 bg-rose-500/5 p-4">
      <div className="text-[11px] font-black uppercase tracking-[0.18em] text-rose-700">Vùng nguy hiểm</div>
      <div className="mt-1 text-sm font-bold text-foreground">Công cụ đặt lại vector</div>
      <p className="mt-2 text-xs font-medium leading-5 text-muted-foreground">
        Thao tác đặt lại cần xác nhận chính xác và bị chặn khi hàng đợi từ điển đang chạy.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => openDictionaryResetDialog('model')}
          disabled={resettingDictionary || !dictionaryIndex || !dictionaryResetAvailability?.canReset}
          aria-label="Mở hộp xác nhận đặt lại mô hình embedding hiện tại"
          title="Xóa vector của mô hình embedding hiện tại sau khi xác nhận chính xác"
          className={actionButtonClass('orange')}
        >
          {resettingDictionary ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
          Đặt lại mô hình
        </button>
        <button
          type="button"
          onClick={() => openDictionaryResetDialog('all')}
          disabled={resettingDictionary || !dictionaryResetAvailability?.canReset}
          aria-label="Mở hộp xác nhận đặt lại toàn bộ vector từ điển"
          title="Xóa toàn bộ bộ đệm vector từ điển, lượt chạy, lỗi và tác vụ lập chỉ mục đang chờ sau khi xác nhận chính xác"
          className={actionButtonClass('rose')}
        >
          {resettingDictionary ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
          Đặt lại toàn bộ
        </button>
      </div>
    </div>
  );
}
