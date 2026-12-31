import { AlertCircle, CheckCircle2, ExternalLink } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { TranslationReviewAudit } from '@/lib/translation-review-audit';
import { applyTranslationLintFixes, DISMISSABLE_LINT_CODES, LINT_CODE_LABELS } from '@/lib/translation-lint';
import type { WorkspaceSuggestion } from '@/contracts/workspace-options';
import {
  getSuggestionScorePercent,
  isSuggestionNotScored,
  getSuggestionNotScoredReason,
  getSuggestionScoreBadgeClass,
  formatScoreTraceMs,
  formatTraceToken,
  getSuggestionHardBlockers,
  formatEvidenceWarning,
  formatMqmError,
} from '@/app/workspace/_lib/suggestion-quality';
import { formatUpdatedAt, formatReviewAuditItem } from '@/app/workspace/_lib/labels';

export function renderReviewAuditPanel(
  audit: TranslationReviewAudit | null,
  title: string,
  lintFix?: { sourceText: string; targetText: string; apply: (text: string) => void; disabled?: boolean },
  lintDismiss?: { disabled?: boolean; dismiss: (code: string) => void; restore: (code: string) => void }
) {
  if (!audit) return null;
  const protectedIssueCount =
    audit.protectedSyntax.missing.length +
    audit.protectedSyntax.unexpected.length +
    (audit.protectedSyntax.lineBreakMismatch ? 1 : 0);
  const lockedMissingCount = audit.glossaryAudit.lockedMissing.length;
  const hasIssues = protectedIssueCount > 0 || lockedMissingCount > 0;

  return (
    <div
      className={cn(
        'mt-3 rounded-xl border px-3 py-2 text-xs leading-5',
        hasIssues
          ? 'border-amber-400/35 bg-amber-500/12 text-amber-900'
          : 'border-emerald-400/30 bg-emerald-500/10 text-emerald-800'
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        {hasIssues ? <AlertCircle className="h-4 w-4 shrink-0" /> : <CheckCircle2 className="h-4 w-4 shrink-0" />}
        <span className="font-black uppercase tracking-[0.14em]">{title}</span>
        <span className="rounded-full border border-current/20 px-2 py-0.5 font-bold">
          {hasIssues ? `${protectedIssueCount + lockedMissingCount} lỗi` : 'Đạt'}
        </span>
      </div>

      {audit.protectedSyntax.status === 'mismatch' ? (
        <div className="mt-2 space-y-1">
          {audit.protectedSyntax.missing.length > 0 ? (
            <div>
              <span className="font-bold">Thiếu cú pháp:</span>{' '}
              {audit.protectedSyntax.missing.map(formatReviewAuditItem).join(', ')}
            </div>
          ) : null}
          {audit.protectedSyntax.unexpected.length > 0 ? (
            <div>
              <span className="font-bold">Cú pháp thừa:</span>{' '}
              {audit.protectedSyntax.unexpected.map(formatReviewAuditItem).join(', ')}
            </div>
          ) : null}
          {audit.protectedSyntax.lineBreakMismatch ? (
            <div>
              <span className="font-bold">Xuống dòng:</span> bản tiếng Anh {audit.protectedSyntax.sourceLineBreaks.length}, bản dịch {audit.protectedSyntax.targetLineBreaks.length}
            </div>
          ) : null}
        </div>
      ) : null}

      {lockedMissingCount > 0 ? (
        <div className="mt-2">
          <span className="font-bold">Thiếu thuật ngữ khóa:</span>{' '}
          {audit.glossaryAudit.lockedMissing
            .map((entry) => `${entry.englishTerm} -> ${entry.vietnameseTerm}`)
            .join('; ')}
        </div>
      ) : null}

      {audit.glossaryAudit.referenceMatched.length > 0 ? (
        <div className="mt-2 text-current/75">
          <span className="font-bold">Thuật ngữ tham khảo:</span>{' '}
          {audit.glossaryAudit.referenceMatched
            .slice(0, 4)
            .map((entry) => `${entry.englishTerm} -> ${entry.vietnameseTerm}`)
            .join('; ')}
        </div>
      ) : null}

      {audit.lint.length > 0 ? (
        <div role="group" className="mt-2 border-t border-current/15 pt-2 text-amber-900" aria-label="Kiểm tra văn phong">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold">Kiểm tra văn phong ({audit.lint.length}):</span>
            {lintFix && audit.lint.filter((issue) => issue.fixed !== undefined).length > 1 ? (
              <button
                type="button"
                disabled={lintFix.disabled}
                onClick={() => lintFix.apply(
                    applyTranslationLintFixes(
                      lintFix.sourceText,
                      lintFix.targetText,
                      audit.lintDismissed.map((issue) => issue.code)
                    )
                  )}
                aria-label={`Sửa tất cả ${audit.lint.filter((issue) => issue.fixed !== undefined).length} lỗi văn phong`}
                className="rounded-full border border-amber-500/40 bg-background/70 px-2 py-0.5 font-bold transition-colors hover:bg-amber-500/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/40 disabled:cursor-not-allowed disabled:opacity-60"
              >
                Sửa tất cả
              </button>
            ) : null}
          </div>
          <ul className="mt-1 space-y-1">
            {audit.lint.map((issue) => (
              <li key={issue.code} className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1">
                  <span className="font-bold">{LINT_CODE_LABELS[issue.code]}:</span> {issue.message}
                </span>
                {lintFix && issue.fixed !== undefined ? (
                  <button
                    type="button"
                    disabled={lintFix.disabled}
                    onClick={() => lintFix.apply(issue.fixed ?? lintFix.targetText)}
                    aria-label={`Sửa: ${issue.message}`}
                    className="rounded-full border border-amber-500/40 bg-background/70 px-2 py-0.5 font-bold transition-colors hover:bg-amber-500/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/40 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    Sửa
                  </button>
                ) : null}
                {lintDismiss && DISMISSABLE_LINT_CODES.has(issue.code) ? (
                  <button
                    type="button"
                    disabled={lintDismiss.disabled}
                    onClick={() => lintDismiss.dismiss(issue.code)}
                    aria-label={`Bỏ qua cảnh báo: ${issue.message}`}
                    title="Cảnh báo sẽ hiện lại nếu bản gốc hoặc bản dịch thay đổi"
                    className="rounded-full border border-amber-500/40 bg-background/70 px-2 py-0.5 font-bold transition-colors hover:bg-amber-500/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/40 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    Bỏ qua
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {lintDismiss && audit.lintDismissed.length > 0 ? (
        <div role="group" className="mt-2 border-t border-current/15 pt-2 text-current/75" aria-label="Cảnh báo văn phong đã bỏ qua">
          <span className="font-bold">Đã bỏ qua ({audit.lintDismissed.length}):</span>
          <ul className="mt-1 space-y-1">
            {audit.lintDismissed.map((issue) => (
              <li key={issue.code} className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1">
                  <span className="font-bold">{LINT_CODE_LABELS[issue.code]}:</span> {issue.message}
                </span>
                <button
                  type="button"
                  disabled={lintDismiss.disabled}
                  onClick={() => lintDismiss.restore(issue.code)}
                  aria-label={`Hiện lại cảnh báo: ${issue.message}`}
                  className="rounded-full border border-amber-500/40 bg-background/70 px-2 py-0.5 font-bold transition-colors hover:bg-amber-500/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/40 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  Hiện lại
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

export function renderWhyThisScore(suggestion: WorkspaceSuggestion, splitWarnings: { qualityWarnings: string[]; operationalWarnings: string[] }) {
  const scorePercent = getSuggestionScorePercent(suggestion);
  const isNotScored = isSuggestionNotScored(suggestion);
  const notScoredReason = getSuggestionNotScoredReason(suggestion);
  const hardBlockers = getSuggestionHardBlockers(suggestion);
  const timingItems = [
    suggestion.contextBuildMs !== undefined ? `Ngữ cảnh ${formatScoreTraceMs(suggestion.contextBuildMs)}` : null,
    suggestion.ragOnlyMs !== undefined ? `RAG ${formatScoreTraceMs(suggestion.ragOnlyMs)}` : null,
    suggestion.llmEvalMs !== undefined ? `LLM ${formatScoreTraceMs(suggestion.llmEvalMs)}` : null,
    suggestion.retryMs !== undefined ? `Thử lại ${formatScoreTraceMs(suggestion.retryMs)}` : null,
  ].filter((item): item is string => Boolean(item));
  const hasScoreMetadata =
    isNotScored ||
    scorePercent !== null ||
    suggestion.qualityVerdict ||
    suggestion.autoApproveEligible !== undefined ||
    hardBlockers.length > 0 ||
    suggestion.scoreReasoning ||
    suggestion.ragEvidenceSummary ||
    splitWarnings.qualityWarnings.length > 0 ||
    splitWarnings.operationalWarnings.length > 0 ||
    suggestion.modelName ||
    suggestion.evaluationVersion ||
    suggestion.ragTrustLevel ||
    suggestion.contextCompleteness ||
    suggestion.contextProfile ||
    suggestion.evaluationMode ||
    suggestion.evaluationJobId ||
    suggestion.qualityFallbackReason ||
    timingItems.length > 0;

  if (!hasScoreMetadata) return null;

  return (
    <details className="mt-3 rounded-lg border border-border bg-card/90 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
      <summary className="cursor-pointer select-none font-black uppercase tracking-[0.14em] text-foreground">
        {isNotScored ? 'Vì sao chưa chấm điểm?' : 'Vì sao có điểm này?'}
      </summary>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <div className="rounded-lg border border-border bg-background px-3 py-2">
          <div className="font-black uppercase tracking-[0.14em] text-foreground">Kết luận</div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {isNotScored ? (
              <span className="rounded-full border border-slate-300 bg-slate-100 px-2 py-0.5 font-black text-slate-700">
                Chưa chấm điểm
              </span>
            ) : null}
            {scorePercent !== null ? (
              <span className={cn('rounded-full border px-2 py-0.5 font-black', getSuggestionScoreBadgeClass(scorePercent))}>
                {Math.round(scorePercent)}/100
              </span>
            ) : null}
            {suggestion.qualityVerdict ? (
              <span className="rounded-full border border-border bg-muted px-2 py-0.5 font-bold text-foreground">
                {formatTraceToken(suggestion.qualityVerdict)}
              </span>
            ) : null}
            {suggestion.autoApproveEligible !== undefined ? (
              <span className={cn(
                'rounded-full border px-2 py-0.5 font-bold',
                suggestion.autoApproveEligible
                  ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700'
                  : 'border-amber-500/25 bg-amber-500/10 text-amber-800'
              )}>
                {suggestion.autoApproveEligible ? 'Đủ điều kiện tự duyệt' : 'Không đủ điều kiện tự duyệt'}
              </span>
            ) : null}
          </div>
          {isNotScored && notScoredReason ? (
            <div className="mt-2 text-amber-800">Cần chấm lại: {notScoredReason}</div>
          ) : null}
          {suggestion.scoreReasoning ? (
            <div className="mt-2 text-foreground/80">{suggestion.scoreReasoning}</div>
          ) : null}
          {suggestion.mqmErrors?.length ? (
            <div className="mt-2 text-foreground/80">
              <span className="font-bold">Lỗi bộ chấm nêu ra:</span>
              <ul className="mt-1 space-y-1">
                {suggestion.mqmErrors.map((error, index) => (
                  <li key={index} className="break-words">- {formatMqmError(error)}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>

        <div className="rounded-lg border border-border bg-background px-3 py-2">
          <div className="font-black uppercase tracking-[0.14em] text-foreground">Lỗi chặn</div>
          {hardBlockers.length > 0 ? (
            <ul className="mt-2 space-y-1 text-rose-700">
              {hardBlockers.map((blocker) => (
                <li key={blocker}>- {blocker}</li>
              ))}
            </ul>
          ) : (
            <div className="mt-2 text-emerald-700">Không ghi nhận lỗi nào.</div>
          )}
        </div>

        <div className="rounded-lg border border-border bg-background px-3 py-2">
          <div className="font-black uppercase tracking-[0.14em] text-foreground">Bằng chứng RAG</div>
          <div className="mt-2 space-y-1">
            {suggestion.ragTrustLevel ? <div><span className="font-bold">Độ tin cậy:</span> {formatTraceToken(suggestion.ragTrustLevel)}</div> : null}
            {suggestion.contextCompleteness ? <div><span className="font-bold">Độ đầy đủ:</span> {formatTraceToken(suggestion.contextCompleteness)}</div> : null}
            {suggestion.contextProfile ? <div><span className="font-bold">Hồ sơ:</span> {formatTraceToken(suggestion.contextProfile)}</div> : null}
            {suggestion.ragEvidenceSummary ? (
              <div><span className="font-bold">Bằng chứng:</span> {suggestion.ragEvidenceSummary}</div>
            ) : (
              <div className="text-muted-foreground">Chưa có tóm tắt bằng chứng.</div>
            )}
          </div>
        </div>

        <div className="rounded-lg border border-border bg-background px-3 py-2">
          <div className="font-black uppercase tracking-[0.14em] text-foreground">Cảnh báo</div>
          {splitWarnings.qualityWarnings.length > 0 ? (
            <div className="mt-2 text-amber-800">
              <span className="font-bold">Chất lượng:</span>{' '}
              {splitWarnings.qualityWarnings.map(formatEvidenceWarning).join(' ')}
            </div>
          ) : null}
          {splitWarnings.operationalWarnings.length > 0 ? (
            <div className="mt-2 text-slate-600">
              <span className="font-bold">Vận hành:</span>{' '}
              {splitWarnings.operationalWarnings.map(formatEvidenceWarning).join(' ')}
            </div>
          ) : null}
          {splitWarnings.qualityWarnings.length === 0 && splitWarnings.operationalWarnings.length === 0 ? (
            <div className="mt-2 text-emerald-700">Không ghi nhận cảnh báo nào.</div>
          ) : null}
        </div>

        <div className="rounded-lg border border-border bg-background px-3 py-2 md:col-span-2">
          <div className="font-black uppercase tracking-[0.14em] text-foreground">Thời gian</div>
          <div className="mt-2 flex flex-wrap gap-2 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
            {suggestion.evaluationMode ? <span>Chế độ: {suggestion.evaluationMode}</span> : null}
            {suggestion.thinkingEnabled !== undefined ? <span>Suy luận: {suggestion.thinkingEnabled ? 'bật' : 'tắt'}</span> : null}
            {suggestion.modelName ? <span>Mô hình: {suggestion.modelName}</span> : null}
            {suggestion.evaluationJobId ? (
              <a
                href={`/ai-tasks?jobId=${encodeURIComponent(suggestion.evaluationJobId)}`}
                className="inline-flex items-center gap-1 text-blue-700 underline-offset-2 hover:underline"
                title="Mở bằng chứng tác vụ AI đã lưu cho điểm này"
              >
                Tác vụ: {suggestion.evaluationJobId}
                <ExternalLink className="h-3 w-3" />
              </a>
            ) : null}
            {suggestion.evaluationRunCircuitKey ? <span>Lượt chạy: {suggestion.evaluationRunCircuitKey}</span> : null}
            {suggestion.evaluationJobCreatedAt ? <span>Vào hàng đợi lúc: {formatUpdatedAt(suggestion.evaluationJobCreatedAt)}</span> : null}
            {suggestion.evaluationVersion ? <span>Phiên bản chấm điểm: {suggestion.evaluationVersion}</span> : null}
            {timingItems.map((item) => <span key={item}>{item}</span>)}
            {suggestion.qualityFallbackReason ? <span>Dự phòng: {suggestion.qualityFallbackReason}</span> : null}
            {suggestion.deepEvaluateReason ? <span>{suggestion.deepEvaluateReason}</span> : null}
          </div>
        </div>
      </div>
    </details>
  );
}
