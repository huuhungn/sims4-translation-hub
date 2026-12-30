import { useState } from 'react';
import { BookOpen, Database, Loader2, Search } from 'lucide-react';
import type {
  DictionaryIndexStatus,
  DictionaryMetricTone,
  GlossarySeedPreview,
  LoadRagHealth,
  RagHealthReport,
  SetPromptsPageMessage,
} from '@/app/prompts/_lib/types';
import { useGlossaryImpact } from '@/app/prompts/_lib/useGlossaryImpact';
import { GlossaryImpactPanel } from '@/components/prompts/GlossaryImpactPanel';
import { GlossarySeedReport } from '@/components/prompts/GlossarySeedReport';
import { actionButtonClass, metricToneTextClass } from '@/components/prompts/tone-classes';
import { cn } from '@/lib/utils';

export function GlossaryOperationsCard({
  dictionaryIndex,
  ragHealth,
  dictionaryQueueState,
  dictionaryQueueTone,
  loadRagHealth,
  setMessage,
}: {
  dictionaryIndex: DictionaryIndexStatus | null;
  ragHealth: RagHealthReport | null;
  dictionaryQueueState: string;
  dictionaryQueueTone: DictionaryMetricTone;
  loadRagHealth: LoadRagHealth;
  setMessage: SetPromptsPageMessage;
}) {
  const [seedingGlossary, setSeedingGlossary] = useState(false);
  const [glossarySeedPreview, setGlossarySeedPreview] = useState<GlossarySeedPreview | null>(null);
  const [backfillingSemantic, setBackfillingSemantic] = useState(false);
  const glossaryImpact = useGlossaryImpact(setMessage);
  const { loadingGlossaryImpact, loadGlossaryImpactAudit } = glossaryImpact;

  const seedRecommendedGlossary = async (dryRun: boolean = false) => {
    setSeedingGlossary(true);
    try {
      const response = await fetch('/api/glossary/seed-recommended', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-editor-id': 'admin@sims4.local',
        },
        body: JSON.stringify({ dryRun }),
      });
      const data = await response.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error?.message ?? 'Không khởi tạo được bảng thuật ngữ.' });
        return;
      }

      setGlossarySeedPreview(data.data);
      if (dryRun) {
        setMessage({
          type: 'success',
          text: `Chạy thử khởi tạo bảng thuật ngữ: ${(data.data.toInsert?.length ?? 0).toLocaleString('vi-VN')} mục sẽ thêm, ${(data.data.toUpdate?.length ?? 0).toLocaleString('vi-VN')} dòng hệ thống sẽ cập nhật, ${(data.data.preservedManual?.length ?? 0).toLocaleString('vi-VN')} dòng thủ công được giữ, ${(data.data.skippedAmbiguous?.length ?? 0).toLocaleString('vi-VN')} mục bỏ qua vì mơ hồ.`,
        });
      } else {
        setMessage({
          type: 'success',
          text: `Đã khởi tạo bảng thuật ngữ: tạo ${data.data.createdCount}, cập nhật ${data.data.updatedCount}, bỏ qua ${data.data.skippedCount}.`,
        });
        void loadRagHealth({ silent: true });
      }
    } catch {
      setMessage({ type: 'error', text: 'Không khởi tạo được bảng thuật ngữ.' });
    } finally {
      setSeedingGlossary(false);
    }
  };

  const backfillApprovedSemanticMemory = async () => {
    setBackfillingSemantic(true);
    try {
      const currentPreflight = ragHealth ?? dictionaryIndex?.preflight ?? null;
      const suggestedLimit = currentPreflight?.semanticBackfill?.suggestedLimit ?? 100;
      const response = await fetch('/api/semantic-memory/backfill-approved', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: suggestedLimit }),
      });
      const data = await response.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error?.message ?? 'Không xếp hàng được bổ sung bộ nhớ ngữ nghĩa.' });
        return;
      }

      setMessage({
        type: 'success',
        text: `Đã xếp hàng bổ sung bộ nhớ ngữ nghĩa: ${Number(data.data?.queuedCount ?? 0).toLocaleString('vi-VN')} tác vụ.`,
      });
      void loadRagHealth({ silent: true });
    } catch {
      setMessage({ type: 'error', text: 'Không xếp hàng được bổ sung bộ nhớ ngữ nghĩa.' });
    } finally {
      setBackfillingSemantic(false);
    }
  };

  const preflight = ragHealth ?? dictionaryIndex?.preflight ?? null;
  const semanticBackfill = preflight?.semanticBackfill ?? null;
  const semanticBackfillRecommended = Boolean(semanticBackfill?.recommended);
  const semanticBackfillMissing = semanticBackfill?.missingApprovedMemory ?? 0;
  const semanticBackfillLimit = semanticBackfill?.suggestedLimit ?? 0;
  const semanticBackfillHelper = semanticBackfill
    ? semanticBackfillRecommended
      ? `${semanticBackfillMissing.toLocaleString('vi-VN')} bản dịch đã duyệt cần bộ nhớ ngữ nghĩa. Mỗi lần xếp hàng tối đa ${semanticBackfillLimit.toLocaleString('vi-VN')}.`
      : 'Bộ nhớ ngữ nghĩa đã duyệt đang cập nhật; hiện chưa cần tác vụ bổ sung.'
    : 'Chạy Kiểm tra trước để xem bộ nhớ bản dịch đã duyệt còn thiếu gì.';

  return (
    <div className="rounded-2xl border border-border bg-muted/30 p-4">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="text-[11px] font-black uppercase tracking-[0.18em] text-muted-foreground">Vận hành</div>
          <div className="mt-1 text-sm font-bold text-foreground">Thao tác hàng đợi, làm mới và bảo trì</div>
        </div>
        <span className={cn('rounded-full border px-2.5 py-1 text-[11px] font-black uppercase tracking-[0.12em]', metricToneTextClass(dictionaryQueueTone), 'border-border bg-background')}>
          {dictionaryQueueState}
        </span>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void seedRecommendedGlossary(true)}
          disabled={seedingGlossary}
          className={actionButtonClass('neutral')}
        >
          {seedingGlossary ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
          Xem trước thuật ngữ Sims
        </button>
        <button
          type="button"
          onClick={() => void seedRecommendedGlossary(false)}
          disabled={seedingGlossary}
          className={actionButtonClass('purple')}
        >
          {seedingGlossary ? <Loader2 className="h-4 w-4 animate-spin" /> : <BookOpen className="h-4 w-4" />}
          Khởi tạo thuật ngữ Sims
        </button>
        <button
          type="button"
          onClick={() => void loadGlossaryImpactAudit()}
          disabled={loadingGlossaryImpact}
          className={actionButtonClass('neutral')}
        >
          {loadingGlossaryImpact ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
          Soát ảnh hưởng bảng thuật ngữ
        </button>
        <button
          type="button"
          onClick={backfillApprovedSemanticMemory}
          disabled={backfillingSemantic || !semanticBackfillRecommended}
          aria-label="Bổ sung bộ nhớ dịch ngữ nghĩa đã duyệt"
          title={semanticBackfillHelper}
          className={actionButtonClass('cyan')}
        >
          {backfillingSemantic ? <Loader2 className="h-4 w-4 animate-spin" /> : <Database className="h-4 w-4" />}
          {backfillingSemantic ? 'Đang xếp hàng bộ nhớ…' : 'Bổ sung bộ nhớ'}
        </button>
      </div>
      <p className="mt-3 text-xs font-medium leading-5 text-muted-foreground">
        Các thao tác này chuẩn bị chất lượng ngữ cảnh. Chúng không xóa vector hay dòng từ điển gốc.
      </p>
      <p className={cn('mt-2 text-xs font-semibold leading-5', semanticBackfillRecommended ? 'text-cyan-700' : 'text-muted-foreground')}>
        {semanticBackfillHelper}
      </p>
      {glossarySeedPreview ? <GlossarySeedReport glossarySeedPreview={glossarySeedPreview} /> : null}
      <GlossaryImpactPanel glossaryImpact={glossaryImpact} />
    </div>
  );
}
