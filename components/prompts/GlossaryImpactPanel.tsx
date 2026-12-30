import { Clipboard, ExternalLink, Loader2, Play } from 'lucide-react';
import {
  GLOSSARY_IMPACT_FILTERS,
  GLOSSARY_IMPACT_BATCH_SIZE,
  formatGlossaryEvidenceScore,
  glossaryEvidenceToneClass,
  formatGlossaryImpactAction,
} from '@/app/prompts/_lib/glossary-impact';
import type { useGlossaryImpact } from '@/app/prompts/_lib/useGlossaryImpact';
import { actionButtonClass } from '@/components/prompts/tone-classes';
import { cn } from '@/lib/utils';

export function GlossaryImpactPanel({ glossaryImpact }: { glossaryImpact: ReturnType<typeof useGlossaryImpact> }) {
  const {
    glossaryImpactAudit,
    selectedGlossaryImpactRows,
    selectedGlossaryImpactCount,
    glossaryImpactFilter,
    setGlossaryImpactFilter,
    glossaryImpactFilterCounts,
    filteredGlossaryImpactRows,
    approvedGlossaryImpactRowIds,
    sampleGlossaryImpactRowIds,
    visibleGlossaryTranslateCount,
    deepEvaluatingGlossaryRows,
    translatingGlossaryRows,
    toggleGlossaryImpactRow,
    selectGlossaryImpactRows,
    openNextGlossaryImpactIssue,
    copyVisibleGlossaryImpactRowIds,
    deepEvaluateSelectedGlossaryRows,
    deepEvaluateNextGlossaryImpactBatch,
    translateNextGlossaryImpactBatch,
  } = glossaryImpact;
  if (!glossaryImpactAudit) return null;

  return (
    <div className="mt-4 rounded-xl border border-cyan-200 bg-cyan-50 px-4 py-3 text-xs font-semibold leading-5 text-cyan-950">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div>
          <div className="font-black uppercase tracking-[0.14em]">Soát ảnh hưởng bảng thuật ngữ</div>
          <div className="mt-2 text-cyan-900">
            {glossaryImpactAudit.totals.approvedReview.toLocaleString('vi-VN')} dòng đã duyệt và {glossaryImpactAudit.totals.needsReview.toLocaleString('vi-VN')} dòng chưa duyệt cần soát thuật ngữ. Chấm điểm sâu chỉ chấm điểm, không duyệt.
          </div>
          <div className="mt-1 text-[11px] text-cyan-800">
            Tạo lúc {new Date(glossaryImpactAudit.generatedAt).toLocaleString('vi-VN')} · giới hạn mẫu {glossaryImpactAudit.sampleLimit.toLocaleString('vi-VN')}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => selectGlossaryImpactRows(approvedGlossaryImpactRowIds)}
            disabled={approvedGlossaryImpactRowIds.length === 0}
            className={actionButtonClass('neutral')}
          >
            Chọn các dòng đã duyệt có vấn đề
          </button>
          <button
            type="button"
            onClick={() => selectGlossaryImpactRows(sampleGlossaryImpactRowIds)}
            disabled={sampleGlossaryImpactRowIds.length === 0}
            className={actionButtonClass('neutral')}
          >
            Chọn mẫu 20 dòng
          </button>
          <button
            type="button"
            onClick={() => void deepEvaluateSelectedGlossaryRows()}
            disabled={deepEvaluatingGlossaryRows || selectedGlossaryImpactCount === 0}
            className={actionButtonClass('blue')}
          >
            {deepEvaluatingGlossaryRows ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            Chấm điểm sâu các dòng đã chọn ({selectedGlossaryImpactCount})
          </button>
          <button
            type="button"
            onClick={() => void deepEvaluateNextGlossaryImpactBatch()}
            disabled={deepEvaluatingGlossaryRows || filteredGlossaryImpactRows.length === 0}
            title={`Xếp hàng ${Math.min(GLOSSARY_IMPACT_BATCH_SIZE, filteredGlossaryImpactRows.length).toLocaleString('vi-VN')} dòng thuật ngữ đang hiển thị tiếp theo theo bộ lọc hiện tại. Chỉ chấm điểm, không duyệt.`}
            className={actionButtonClass('purple')}
          >
            {deepEvaluatingGlossaryRows ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            Chấm điểm sâu {Math.min(GLOSSARY_IMPACT_BATCH_SIZE, filteredGlossaryImpactRows.length)} dòng tiếp theo
          </button>
          <button
            type="button"
            onClick={() => void translateNextGlossaryImpactBatch()}
            disabled={translatingGlossaryRows || visibleGlossaryTranslateCount === 0}
            title={`Xếp hàng dịch bằng AI cho ${Math.min(GLOSSARY_IMPACT_BATCH_SIZE, visibleGlossaryTranslateCount).toLocaleString('vi-VN')} dòng đang hiển thị tiếp theo mà bằng chứng đề xuất dịch bằng AI trước khi soát.`}
            className={actionButtonClass('emerald')}
          >
            {translatingGlossaryRows ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            Dịch bằng AI {Math.min(GLOSSARY_IMPACT_BATCH_SIZE, visibleGlossaryTranslateCount)} dòng tiếp theo
          </button>
          <button
            type="button"
            onClick={openNextGlossaryImpactIssue}
            disabled={filteredGlossaryImpactRows.length === 0}
            className={actionButtonClass('cyan')}
          >
            <ExternalLink className="h-4 w-4" />
            Mở vấn đề tiếp theo
          </button>
          <button
            type="button"
            onClick={() => void copyVisibleGlossaryImpactRowIds()}
            disabled={filteredGlossaryImpactRows.length === 0}
            className={actionButtonClass('neutral')}
          >
            <Clipboard className="h-4 w-4" />
            Sao chép ID các dòng đang hiển thị
          </button>
        </div>
      </div>
      <div className="mt-4 grid gap-2 md:grid-cols-4">
        {glossaryImpactAudit.terms.map((term) => (
          <div key={term.englishTerm} className="rounded-lg border border-cyan-200 bg-white/70 px-3 py-2">
            <div className="font-black text-foreground">{term.englishTerm} -&gt; {term.canonicalVietnamese}</div>
            <div className="mt-1 text-[11px] text-cyan-800">
              {term.canonicalPresent.toLocaleString('vi-VN')} đạt / {term.canonicalMissing.toLocaleString('vi-VN')} thiếu
            </div>
            <div className="mt-1 text-[11px] text-cyan-800">
              Đã duyệt {term.approvedReview.toLocaleString('vi-VN')} · cần soát {term.needsReview.toLocaleString('vi-VN')}
            </div>
            <div className="mt-1 text-[11px] text-cyan-700">
              {Object.entries(term.variantCounts).slice(0, 3).map(([label, count]) => `${label}: ${count}`).join('; ') || 'Không phát hiện biến thể'}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {GLOSSARY_IMPACT_FILTERS.map((filter) => (
          <button
            key={filter.value}
            type="button"
            onClick={() => setGlossaryImpactFilter(filter.value)}
            className={cn(
              'inline-flex min-h-8 items-center gap-1 rounded-full border px-3 py-1 text-[11px] font-black uppercase tracking-[0.1em] transition',
              glossaryImpactFilter === filter.value
                ? 'border-cyan-700 bg-cyan-700 text-white'
                : 'border-cyan-200 bg-white/70 text-cyan-800 hover:bg-cyan-100'
            )}
          >
            {filter.label}
            <span className="rounded-full bg-background/80 px-1.5 py-0.5 text-[10px] text-cyan-900">
              {glossaryImpactFilterCounts[filter.value].toLocaleString('vi-VN')}
            </span>
          </button>
        ))}
      </div>
      {filteredGlossaryImpactRows.length ? (
        <div className="mt-4 max-h-72 overflow-y-auto rounded-lg border border-cyan-200 bg-white/70">
          {filteredGlossaryImpactRows.map((row) => {
            const selected = selectedGlossaryImpactRows.includes(row.id);
            const evidence = row.evaluationEvidence;
            return (
              <div key={`${row.englishTerm}-${row.id}`} className="grid gap-2 border-b border-cyan-100 px-3 py-2 last:border-b-0 md:grid-cols-[auto_minmax(7rem,0.25fr)_minmax(0,1fr)_auto] md:items-start">
                <label className="flex items-center gap-2 text-[11px] font-black uppercase tracking-[0.1em] text-cyan-900">
                  <input
                    type="checkbox"
                    checked={selected}
                    onChange={() => toggleGlossaryImpactRow(row.id)}
                    className="h-4 w-4 rounded border-cyan-300 text-cyan-700"
                  />
                  #{row.id}
                </label>
                <div>
                  <div className="font-black text-foreground">{row.englishTerm}</div>
                  <div className="text-[11px] uppercase tracking-[0.1em] text-cyan-700">{row.severity}</div>
                  <div className="text-[11px] text-cyan-700">{row.variant ?? 'thiếu thuật ngữ chuẩn'}</div>
                </div>
                <div className="min-w-0 text-[11px] leading-5 text-cyan-950">
                  <div className="truncate"><span className="font-black">Nguồn:</span> {row.sourcePreview}</div>
                  <div className="truncate"><span className="font-black">VI:</span> {row.vietnamesePreview}</div>
                  {evidence ? (
                    <div className="mt-1 flex flex-wrap gap-1.5 text-[10px]">
                      <span className={cn('rounded-full border px-2 py-0.5 font-black', glossaryEvidenceToneClass(evidence))}>
                        {formatGlossaryEvidenceScore(evidence)}
                      </span>
                      <span className="rounded-full border border-cyan-200 bg-cyan-50 px-2 py-0.5 font-black text-cyan-800">
                        chế độ {evidence.latestMode}
                      </span>
                      {evidence.hardBlockers.length ? (
                        <span className="rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 font-black text-rose-700">
                          lỗi chặn
                        </span>
                      ) : null}
                      {evidence.glossaryLockedMissing.length ? (
                        <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 font-black text-amber-800">
                          vấn đề thuật ngữ
                        </span>
                      ) : null}
                      {evidence.timedOutSources.length || evidence.skippedOptionalSources.length ? (
                        <span className="rounded-full border border-orange-200 bg-orange-50 px-2 py-0.5 font-black text-orange-800">
                          quá thời gian xử lý
                        </span>
                      ) : null}
                      <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 font-black text-slate-700">
                        {formatGlossaryImpactAction(evidence.recommendedNextAction)}
                      </span>
                    </div>
                  ) : (
                    <div className="mt-1 text-[10px] font-bold text-cyan-700">Chưa tải bằng chứng cho dòng này.</div>
                  )}
                </div>
                <a href={row.workspaceHref} className={actionButtonClass('blue')}>
                  <ExternalLink className="h-4 w-4" />
                  Không gian dịch
                </a>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="mt-4 rounded-lg border border-cyan-200 bg-white/70 px-3 py-2 text-cyan-800">
          Không có dòng mẫu nào khớp bộ lọc thuật ngữ này.
        </div>
      )}
    </div>
  );
}
