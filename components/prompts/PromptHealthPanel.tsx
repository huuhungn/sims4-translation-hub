import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import { summarizeScoreFreshness } from '@/app/prompts/_lib/rag-health';
import type { RagHealthReport } from '@/app/prompts/_lib/types';
import type { usePromptEditor } from '@/app/prompts/_lib/usePromptEditor';
import { PromptDiffCard } from '@/components/prompts/PromptDiffCard';
import { buildPromptQualityDiagnostics } from '@/lib/prompt-diagnostics';
import { cn } from '@/lib/utils';

export function PromptHealthPanel({
  promptEditor,
  preflight,
}: {
  promptEditor: ReturnType<typeof usePromptEditor>;
  preflight: RagHealthReport | null;
}) {
  const { promptConfigLoaded, evalPrompt, fallbackPrompt } = promptEditor;
  const { scoreFreshness, staleScoreCount, scoreFreshnessDetail } = summarizeScoreFreshness(preflight);
  const promptDiagnostics = promptConfigLoaded
    ? buildPromptQualityDiagnostics({
        evaluationPrompt: evalPrompt,
        fallbackPrompt,
      })
    : null;
  const promptHealthPass = Boolean(
    promptDiagnostics &&
      promptDiagnostics.evaluation.missingCount === 0 &&
      promptDiagnostics.fallback.missingCount === 0
  );
  const promptIsCustomSafe = Boolean(
    promptHealthPass && promptDiagnostics?.recommendedDiff.differsFromRecommended
  );

  return (
    <section className="rounded-2xl border border-border bg-card p-5 shadow-sm">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <div className="text-[11px] font-black uppercase tracking-[0.18em] text-indigo-600">Tình trạng prompt</div>
          <h2 className="mt-1 text-lg font-black text-foreground">
            {promptConfigLoaded && promptDiagnostics
              ? `Danh sách kiểm tra an toàn của bản đề xuất ${promptDiagnostics.recommendedVersion}`
              : 'Đang kiểm tra tình trạng prompt…'}
          </h2>
          <p className="mt-2 max-w-3xl text-xs font-semibold leading-5 text-muted-foreground">
            Các mục này kiểm tra khái niệm an toàn của bộ chấm và đầu vào ngữ cảnh dự phòng. Prompt tùy chỉnh vẫn có thể an toàn dù khác văn bản đề xuất.
          </p>
        </div>
        <span className={cn(
          'inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-[11px] font-black uppercase tracking-[0.14em]',
          !promptConfigLoaded
            ? 'border-blue-200 bg-blue-50 text-blue-700'
            : promptHealthPass
            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
            : 'border-amber-200 bg-amber-50 text-amber-800'
        )}>
          {!promptConfigLoaded ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : promptHealthPass ? (
            <CheckCircle2 className="h-3.5 w-3.5" />
          ) : (
            <AlertCircle className="h-3.5 w-3.5" />
          )}
          {!promptConfigLoaded
            ? 'Đang kiểm tra'
            : promptIsCustomSafe
              ? 'Tùy chỉnh, an toàn'
              : promptHealthPass
                ? 'Prompt đạt'
                : 'Prompt có cảnh báo'}
        </span>
      </div>

      {promptConfigLoaded && promptDiagnostics ? (
        <div className="mt-4 grid gap-3 lg:grid-cols-3">
          <div className="rounded-xl border border-border bg-muted/25 p-3">
            <div className="text-[10px] font-black uppercase tracking-[0.14em] text-muted-foreground">Khái niệm an toàn khi chấm điểm</div>
            <div className="mt-2 flex flex-wrap gap-2">
              {promptDiagnostics.evaluation.requiredConcepts.map((item) => (
                <span
                  key={item.key}
                  title={item.detail}
                  className={cn(
                    'rounded-full border px-2.5 py-1 text-[11px] font-black',
                    item.ok
                      ? 'border-emerald-200 bg-background text-emerald-700'
                      : 'border-amber-200 bg-amber-50 text-amber-800'
                  )}
                >
                  {item.ok ? 'Đạt' : 'Thiếu'} | {item.label}
                </span>
              ))}
            </div>
          </div>
          <div className="rounded-xl border border-border bg-muted/25 p-3">
            <div className="text-[10px] font-black uppercase tracking-[0.14em] text-muted-foreground">Đầu vào dự phòng</div>
            <div className="mt-2 flex flex-wrap gap-2">
              {promptDiagnostics.fallback.requiredPlaceholders.map((item) => (
                <span
                  key={item.key}
                  title={item.detail}
                  className={cn(
                    'rounded-full border px-2.5 py-1 font-mono text-[11px] font-black',
                    item.ok
                      ? 'border-emerald-200 bg-background text-emerald-700'
                      : 'border-amber-200 bg-amber-50 text-amber-800'
                  )}
                >
                  {item.ok ? 'Đạt' : 'Thiếu'} {item.label}
                </span>
              ))}
            </div>
          </div>
          <div className="rounded-xl border border-border bg-muted/25 p-3">
            <div className="text-[10px] font-black uppercase tracking-[0.14em] text-muted-foreground">Dấu vân tay prompt đang dùng</div>
            <div className="mt-2 space-y-1 text-xs font-semibold leading-5 text-muted-foreground">
              <div>
                Phiên bản:{' '}
                <span className="font-mono font-black text-foreground">
                  {scoreFreshness?.evaluationVersion ?? 'Chạy Kiểm tra trước'}
                </span>
              </div>
              <div>
                Hash:{' '}
                <span className="font-mono font-black text-foreground">
                  {scoreFreshness?.promptHash ? scoreFreshness.promptHash.slice(0, 12) : 'Chạy Kiểm tra trước'}
                </span>
              </div>
              <div>
                Độ mới của điểm:{' '}
                <span className={cn('font-black', staleScoreCount > 0 ? 'text-amber-700' : 'text-emerald-700')}>
                  {scoreFreshnessDetail}
                </span>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs font-semibold text-blue-800">
          Đang kiểm tra tình trạng prompt. Cảnh báo thiếu khái niệm sẽ ẩn cho đến khi cấu hình prompt đang dùng tải xong.
        </div>
      )}

      {promptDiagnostics?.warnings.length ? (
        <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-900">
          {promptDiagnostics.warnings.slice(0, 4).map((warning) => (
            <div key={warning}>{warning}</div>
          ))}
        </div>
      ) : null}
      {promptIsCustomSafe ? (
        <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold leading-5 text-emerald-800">
          Mô hình này dùng prompt tùy chỉnh, nhưng đã có đủ mọi khái niệm an toàn và đầu vào dự phòng bắt buộc.
        </div>
      ) : null}

      {promptDiagnostics ? (
        <details className="mt-3 rounded-xl border border-border bg-muted/20 px-4 py-3">
          <summary className="cursor-pointer text-[11px] font-black uppercase tracking-[0.18em] text-muted-foreground">
            Xem trước khác biệt so với prompt đề xuất
          </summary>
          <div className="mt-3 grid gap-3 lg:grid-cols-2">
            <PromptDiffCard label="Prompt chấm điểm" diff={promptDiagnostics.recommendedDiff.evaluation} />
            <PromptDiffCard label="Prompt dịch dự phòng" diff={promptDiagnostics.recommendedDiff.fallback} />
          </div>
        </details>
      ) : null}
    </section>
  );
}
