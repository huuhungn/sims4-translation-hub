import { FileJson, Info } from 'lucide-react';
import type { usePromptEditor } from '@/app/prompts/_lib/usePromptEditor';
import { PROMPT_TONE_STYLES } from '@/lib/prompt-defaults';

export function PromptTextFields({ promptEditor }: { promptEditor: ReturnType<typeof usePromptEditor> }) {
  const {
    evalPrompt,
    setEvalPrompt,
    fallbackPrompt,
    setFallbackPrompt,
    setActiveField,
    evaluationRef,
    fallbackRef,
    applyBalancedToneStyle,
  } = promptEditor;
  const tooltipClassName =
    'absolute left-0 top-full z-20 mt-2 hidden w-80 rounded-2xl border border-border bg-white/95 p-4 text-xs font-medium normal-case tracking-normal text-muted-foreground shadow-xl backdrop-blur group-hover:block group-focus-within:block';

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-8">
      <div>
        <div className="mb-3 flex items-center gap-2">
          <label htmlFor="prompt-evaluation" className="flex items-center gap-2 text-sm font-bold text-indigo-600 uppercase tracking-widest">
            <FileJson className="w-4 h-4" /> Prompt chấm điểm
          </label>
          <div className="group relative">
            <button
              type="button"
              aria-label="Thông tin prompt chấm điểm"
              className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-indigo-200 bg-indigo-50 text-indigo-600 shadow-sm"
            >
              <Info className="h-3.5 w-3.5" />
            </button>
            <div className={tooltipClassName}>
              <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-indigo-500">Chấm điểm</div>
              <div className="mt-2 leading-relaxed">
                Dùng để chấm điểm và chọn bản dịch tốt nhất trong các phương án đã có.
              </div>
            </div>
          </div>
        </div>
        <textarea
          id="prompt-evaluation"
          ref={evaluationRef}
          rows={16}
          value={evalPrompt}
          onChange={(e) => setEvalPrompt(e.target.value)}
          onFocus={() => setActiveField('evaluation')}
          className="w-full rounded-2xl border-border bg-card p-5 font-mono text-[13px] font-medium leading-relaxed text-emerald-800 shadow-inner resize-none focus:border-indigo-500 focus:ring-indigo-500"
          spellCheck={false}
        />
      </div>

      <div>
        <div className="mb-3 flex items-center gap-2">
          <label htmlFor="prompt-fallback" className="flex items-center gap-2 text-sm font-bold text-emerald-600 uppercase tracking-widest">
            <FileJson className="w-4 h-4" /> Prompt dịch dự phòng
          </label>
          <div className="group relative">
            <button
              type="button"
              aria-label="Thông tin prompt dịch dự phòng"
              className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-emerald-200 bg-emerald-50 text-emerald-600 shadow-sm"
            >
              <Info className="h-3.5 w-3.5" />
            </button>
            <div className={tooltipClassName}>
              <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-emerald-500">Dịch mới</div>
              <div className="mt-2 leading-relaxed">
                Dùng để tạo bản dịch mới khi chưa có phương án phù hợp.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={applyBalancedToneStyle}
            title="Thêm hoặc làm mới phần giọng văn trung tính, thân thiện trong prompt này"
            className="ml-auto inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 text-xs font-bold text-emerald-700 transition hover:bg-emerald-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60"
          >
            Giọng văn {PROMPT_TONE_STYLES.balanced.label}
          </button>
        </div>
        <textarea
          id="prompt-fallback"
          ref={fallbackRef}
          rows={16}
          value={fallbackPrompt}
          onChange={(e) => setFallbackPrompt(e.target.value)}
          onFocus={() => setActiveField('fallback')}
          className="w-full rounded-2xl border-border bg-card p-5 font-mono text-[13px] font-medium leading-relaxed text-blue-800 shadow-inner resize-none focus:border-emerald-500 focus:ring-emerald-500"
          spellCheck={false}
        />
      </div>
    </div>
  );
}
