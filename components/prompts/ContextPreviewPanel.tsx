import type { ContextPreview } from '@/app/prompts/_lib/types';

export function ContextPreviewPanel({ contextPreview }: { contextPreview: ContextPreview | null }) {
  if (!contextPreview?.contextPack) return null;

  return (
    <section className="rounded-2xl border border-border bg-muted/60 p-5">
      <div className="flex items-center justify-between gap-4">
        <div>
          <div className="text-xs font-bold uppercase tracking-[0.18em] text-muted-foreground">Xem trước gói ngữ cảnh AI</div>
          <div className="mt-1 text-sm font-bold text-foreground">
            #{contextPreview.translation?.id} {contextPreview.translation?.instanceId}
          </div>
        </div>
        <span className="rounded-full border border-border bg-card px-3 py-1 text-xs font-bold text-muted-foreground">
          {contextPreview.translation?.dlcTag ?? 'BASE_GAME'}
        </span>
      </div>
      <div className="mt-4 rounded-xl border border-blue-500/20 bg-blue-500/10 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[11px] font-black uppercase tracking-[0.16em] text-blue-700">Bằng chứng RAG được chọn</div>
            <div className="mt-1 text-xs font-semibold text-blue-900">
              {contextPreview.contextPack.retrievalTrace?.retrievalVersion ?? 'sims4-rag-v1'} |{' '}
              {contextPreview.contextPack.retrievalTrace?.latencyMs?.toLocaleString('vi-VN') ?? '0'}ms |{' '}
              {contextPreview.contextPack.rerankUsed || contextPreview.contextPack.retrievalTrace?.rerank?.used ? 'Có dùng LLM rerank' : 'Kết hợp lai'}
            </div>
          </div>
          {contextPreview.contextPack.evidenceWarnings?.length ? (
            <span className="rounded-full border border-amber-300 bg-amber-100 px-3 py-1 text-[11px] font-black uppercase tracking-[0.12em] text-amber-800">
              {contextPreview.contextPack.evidenceWarnings.length} cảnh báo
            </span>
          ) : (
            <span className="rounded-full border border-emerald-300 bg-emerald-100 px-3 py-1 text-[11px] font-black uppercase tracking-[0.12em] text-emerald-800">
              Bằng chứng sạch
            </span>
          )}
        </div>
        {contextPreview.contextPack.selectedEvidence?.length ? (
          <div className="mt-3 grid gap-2 md:grid-cols-2">
            {contextPreview.contextPack.selectedEvidence.slice(0, 6).map((item) => (
              <div key={item.id} className="rounded-lg border border-border bg-background px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-black uppercase tracking-[0.12em] text-muted-foreground">
                  <span>{item.kind} / {item.trustLevel}</span>
                  {typeof item.fusionScore === 'number' ? <span>{Math.round(item.fusionScore * 100)}%</span> : null}
                </div>
                <div className="mt-1 text-xs font-bold text-foreground">{item.sourceLabel}</div>
                <div className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                  {item.vietnameseText ?? item.referenceText}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="mt-3 rounded-lg border border-dashed border-border bg-background px-3 py-2 text-xs text-muted-foreground">
            Không có bằng chứng có cấu trúc nào được chọn cho bản xem trước này.
          </div>
        )}
        {contextPreview.contextPack.evidenceWarnings?.length ? (
          <div className="mt-3 text-xs font-semibold text-amber-800">
            Cảnh báo: {contextPreview.contextPack.evidenceWarnings.join(', ')}
          </div>
        ) : null}
      </div>
      <div className="mt-4 grid grid-cols-1 gap-3 xl:grid-cols-2">
        {[
          ['Siêu dữ liệu nguồn', contextPreview.contextPack.sourceMeta],
          ['Quy tắc định dạng', contextPreview.contextPack.formatRules],
          ['Bảng thuật ngữ', contextPreview.contextPack.glossaryText],
          ['Bộ nhớ đã duyệt', contextPreview.contextPack.approvedMemory],
          ['Tham khảo khớp chính xác từ ngôn ngữ khác', contextPreview.contextPack.crossLocaleExactReferences],
          ['Ngữ cảnh từ điển ngữ nghĩa', contextPreview.contextPack.dictionaryContext],
          ['Bộ nhớ phương án', contextPreview.contextPack.candidateMemory],
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl border border-border bg-background p-3">
            <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-muted-foreground">{label}</div>
            <pre className="mt-2 max-h-44 overflow-auto whitespace-pre-wrap text-xs leading-relaxed text-foreground">{value}</pre>
          </div>
        ))}
      </div>
    </section>
  );
}
