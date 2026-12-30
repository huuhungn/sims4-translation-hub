'use client';

import Link from 'next/link';
import {
  Ban,
  Clipboard,
  Code2,
  Database,
  ExternalLink,
  FileJson,
  Info,
  Layers,
  Loader2,
  RefreshCcw,
  X,
} from 'lucide-react';
import { ModalDialog } from '@/components/admin/ModalDialog';
import { cn } from '@/lib/utils';
import { buildWorkspaceFocusHref } from '@/lib/workspace-url';
import {
  buildEvaluationTimingDetail,
  buildLlmDebugBundle,
  buildRagSourceHealthDetail,
  buildSourceOptionsBundle,
  getDetailTabPayload,
  getDictionaryReindexRunIdFromDetail,
  getFailureSourceIds,
} from '../_lib/debug-bundles';
import {
  canShowDictionaryRunStop,
  formatApprovalSummary,
  formatDate,
  formatDuration,
  formatNotScoredCategory,
  formatOpsScoreLabel,
  formatStoppedJobProgress,
  getJobStatusLabel,
  getKindLabel,
  isEvaluateOnlyJob,
  isOpsScoreNotScored,
  isStoppedJob,
} from '../_lib/job-format';
import {
  asRecord,
  readApprovalResults,
  readApprovalSummary,
  readEvaluationRowTimingReports,
} from '../_lib/payload-readers';
import type { DetailTab, EvaluationApprovalResult, OpsJobDetail } from '../_lib/types';
import { EvaluationSourceTimingPanel } from './EvaluationSourceTimingPanel';
import { JobDetailPanel } from './JobDetailPanel';

const DETAIL_TABS: Array<{ value: DetailTab; label: string; icon: typeof Info }> = [
  { value: 'summary', label: 'Tóm tắt', icon: Info },
  { value: 'scores', label: 'Điểm', icon: Layers },
  { value: 'rag', label: 'Ngữ cảnh RAG', icon: Database },
  { value: 'raw', label: 'JSON thô', icon: FileJson },
];

export function JobDetailDrawer(props: {
  jobId: string | null;
  detail: OpsJobDetail | null;
  activeTab: DetailTab;
  loading: boolean;
  error: string | null;
  onTabChange: (tab: DetailTab) => void;
  onClose: () => void;
  onRefresh: () => void | undefined;
  onCopy: (label: string, value: unknown) => void;
  /** Result of the last action, also shown here because the page behind the open dialog is inert. */
  message: { type: 'success' | 'error'; text: string } | null;
  onStopDictionaryRun: (runId: string) => void;
  busyAction: string | null;
}) {
  if (!props.jobId) return null;

  const selectedTabPayload = getDetailTabPayload(props.detail, props.activeTab);
  const sourceOptionsBundle = buildSourceOptionsBundle(props.detail);
  const contextPack = asRecord(props.detail?.rag.contextPack ?? null);
  const dictionaryIndex = props.detail?.rag.dictionaryIndex ?? null;
  const dictionaryEffectiveProgress = props.detail?.rag.dictionaryOperations?.effectiveProgress ?? null;
  const dictionaryRunId = getDictionaryReindexRunIdFromDetail(props.detail);
  const dictionaryOperations = asRecord(props.detail?.rag.dictionaryOperations ?? null);
  const failureSummary = asRecord(dictionaryOperations?.failureSummary ?? null);
  const failureSourceIds = getFailureSourceIds(failureSummary);
  const ragSourceHealth = buildRagSourceHealthDetail(props.detail);
  const evaluationTiming = buildEvaluationTimingDetail(props.detail);
  const evaluationRowTimingReports = readEvaluationRowTimingReports(props.detail);
  const canStopDictionaryRun = Boolean(
    dictionaryRunId &&
      props.detail &&
      canShowDictionaryRunStop(props.detail.job)
  );
  const approvalSummary = props.detail
    ? readApprovalSummary(props.detail.job.progress) ?? readApprovalSummary(props.detail.job.returnValue)
    : null;
  const detailEvaluateOnly = props.detail ? isEvaluateOnlyJob(props.detail.job) : false;
  const approvalResults = props.detail
    ? [
        ...readApprovalResults(props.detail.job.progress),
        ...readApprovalResults(props.detail.job.returnValue),
      ].filter((result, index, all) =>
        all.findIndex((candidate) => candidate.translationId === result.translationId) === index
      )
    : [];

  return (
    <ModalDialog
      labelledBy="ai-job-detail-title"
      closeOnBackdrop
      onClose={props.onClose}
      className="m-0 ml-auto h-dvh max-h-none w-full max-w-[980px] border-l border-border bg-background text-foreground shadow-2xl backdrop:bg-black/55"
    >
      <div className="flex h-full flex-col">
        <header className="border-b border-border px-4 py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.18em] text-blue-700">
                <Code2 className="h-4 w-4" />
                Chi tiết tác vụ AI
              </div>
              <h2 id="ai-job-detail-title" className="mt-2 truncate font-mono text-lg font-black text-foreground">{props.jobId}</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Gói gỡ lỗi có thể sao chép để phân tích bằng LLM: điểm chấm, ngữ cảnh RAG và trạng thái hàng đợi thô.
              </p>
            </div>
            <button
              type="button"
              aria-label="Đóng chi tiết tác vụ AI"
              onClick={props.onClose}
              className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border bg-secondary text-secondary-foreground transition hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={props.onRefresh}
              disabled={props.loading}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-border bg-secondary px-3 py-1.5 text-xs font-bold text-secondary-foreground transition hover:bg-accent disabled:cursor-wait disabled:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <RefreshCcw className={cn('h-3.5 w-3.5', props.loading ? 'animate-spin' : '')} />
              Làm mới
            </button>
            <button
              type="button"
              onClick={() => props.onCopy('JSON của thẻ đang chọn', selectedTabPayload)}
              disabled={!props.detail}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-blue-500/30 bg-blue-500/10 px-3 py-1.5 text-xs font-bold text-blue-700 transition hover:bg-blue-500/15 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Clipboard className="h-3.5 w-3.5" />
              Sao chép JSON của thẻ
            </button>
            <button
              type="button"
              onClick={() => props.onCopy('gói gỡ lỗi LLM', buildLlmDebugBundle(props.detail))}
              disabled={!props.detail}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-bold text-emerald-700 transition hover:bg-emerald-500/15 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Clipboard className="h-3.5 w-3.5" />
              Sao chép gói LLM
            </button>
            <button
              type="button"
              onClick={() => props.onCopy('bản tiếng Anh và phương án', sourceOptionsBundle)}
              disabled={!props.detail}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-purple-500/30 bg-purple-500/10 px-3 py-1.5 text-xs font-bold text-purple-700 transition hover:bg-purple-500/15 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Clipboard className="h-3.5 w-3.5" />
              Sao chép bản tiếng Anh/phương án
            </button>
            {dictionaryRunId ? (
              <>
                {canStopDictionaryRun ? (
                  <button
                    type="button"
                    onClick={() => props.onStopDictionaryRun(dictionaryRunId)}
                    disabled={props.busyAction === `stop-run:${dictionaryRunId}`}
                    aria-label={`Dừng lượt lập lại chỉ mục từ điển đang chạy ${dictionaryRunId}`}
                    title="Dừng lượt lập lại chỉ mục từ điển bền vững đang chạy, không phải dòng lịch sử đã hoàn tất."
                    className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-orange-500/30 bg-orange-500/10 px-3 py-1.5 text-xs font-bold text-orange-700 transition hover:bg-orange-500/15 disabled:cursor-wait disabled:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {props.busyAction === `stop-run:${dictionaryRunId}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Ban className="h-3.5 w-3.5" />}
                    Dừng lượt chạy hiện tại
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => props.onCopy('tóm tắt lỗi từ điển', failureSummary)}
                  disabled={!failureSummary}
                  className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-bold text-rose-700 transition hover:bg-rose-500/15 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Clipboard className="h-3.5 w-3.5" />
                  Sao chép lỗi
                </button>
                <button
                  type="button"
                  onClick={() => props.onCopy('ID nguồn bị lỗi của từ điển', failureSourceIds.join('\n'))}
                  disabled={failureSourceIds.length === 0}
                  className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-bold text-rose-700 transition hover:bg-rose-500/15 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Clipboard className="h-3.5 w-3.5" />
                  Sao chép ID lỗi
                </button>
              </>
            ) : null}
          </div>
          {props.message ? (
            <div role="status" className={cn('mt-3 text-sm font-semibold', props.message.type === 'error' ? 'text-rose-700' : 'text-emerald-700')}>
              {props.message.text}
            </div>
          ) : null}
        </header>

        <div className="border-b border-border px-4 py-3">
          <div className="flex flex-wrap gap-2">
            {DETAIL_TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = props.activeTab === tab.value;
              return (
                <button
                  key={tab.value}
                  type="button"
                  onClick={() => props.onTabChange(tab.value)}
                  className={cn(
                    'inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-black transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    isActive
                      ? 'border-blue-500/35 bg-blue-500/15 text-blue-700'
                      : 'border-border bg-secondary text-muted-foreground hover:bg-accent hover:text-foreground'
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          {props.loading && !props.detail ? (
            <div className="flex min-h-60 flex-col items-center justify-center text-muted-foreground">
              <Loader2 className="mb-3 h-6 w-6 animate-spin text-blue-700" />
              Đang tải dữ liệu chi tiết tác vụ AI…
            </div>
          ) : props.error ? (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700">
              {props.error}
            </div>
          ) : !props.detail ? (
            <div className="rounded-lg border border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground">
              Chưa tải chi tiết tác vụ.
            </div>
          ) : props.activeTab === 'summary' ? (
            <div className="grid gap-3 lg:grid-cols-2">
              <DetailField label="Trạng thái" value={getJobStatusLabel(props.detail.job)} />
              <DetailField label="Loại" value={getKindLabel(props.detail.job.kind)} />
              <DetailField label="Thời gian chạy" value={formatDuration(props.detail.job.status === 'waiting' || props.detail.job.status === 'delayed' ? 0 : (props.detail.job.durationMs ?? props.detail.job.ageMs ?? 0))} />
              <DetailField label="Số lần thử" value={String(props.detail.job.attemptsMade)} />
              {dictionaryRunId ? <DetailField label="Lượt chạy từ điển" value={dictionaryRunId} /> : null}
              <DetailField label="Tạo lúc" value={formatDate(props.detail.job.createdAt)} />
              <DetailField label="Kết thúc lúc" value={formatDate(props.detail.job.finishedAt)} />
              <DetailField
                label="Bản dịch"
                value={
                  props.detail.batchTranslations.length > 0
                    ? `${props.detail.batchTranslations.length} dòng trong lô`
                    : props.detail.translation
                      ? `#${props.detail.translation.id} ${props.detail.translation.instanceId}`
                      : '-'
                }
              />
              {approvalSummary ? (
                <DetailField
                  label={detailEvaluateOnly ? 'Kết quả chấm điểm' : 'Kết quả duyệt'}
                  value={formatApprovalSummary(approvalSummary, detailEvaluateOnly) ?? '-'}
                />
              ) : null}
              {isStoppedJob(props.detail.job) ? (
                <DetailField
                  label="Tiến độ khi dừng"
                  value={formatStoppedJobProgress(props.detail.job)}
                />
              ) : null}
              <DetailField
                label="Chỉ mục vector từ điển"
                value={
                  dictionaryIndex
                    ? dictionaryEffectiveProgress
                      ? `${dictionaryEffectiveProgress.effectiveProcessedPercent.toFixed(2)}% thực tế (${dictionaryEffectiveProgress.pendingSources.toLocaleString('vi-VN')} đang chờ, ${dictionaryIndex.missingSources.toLocaleString('vi-VN')} còn thiếu thô) ${dictionaryIndex.embeddingModel}`
                      : `${dictionaryIndex.coveragePercent.toFixed(2)}% độ phủ thô (${dictionaryIndex.indexedSources}/${dictionaryIndex.dictionaryRows}) ${dictionaryIndex.embeddingModel}`
                    : '-'
                }
              />
              {props.detail.job.previousAttemptError ? (
                <div className="lg:col-span-2">
                  <JobDetailPanel title="Cảnh báo lần chạy trước" value={props.detail.job.previousAttemptError} />
                </div>
              ) : null}
              {props.detail.job.staleReason ? (
                <div className="lg:col-span-2">
                  <JobDetailPanel title="Cảnh báo tác vụ treo" value={props.detail.job.staleReason} />
                </div>
              ) : null}
              {ragSourceHealth ? (
                <div className="lg:col-span-2">
                  <JobDetailPanel title="Tình trạng nguồn RAG" value={ragSourceHealth} />
                </div>
              ) : null}
              {evaluationTiming ? (
                <div className="lg:col-span-2">
                  <JobDetailPanel title="Thời gian chấm điểm" value={evaluationTiming} />
                </div>
              ) : null}
              {evaluationRowTimingReports.length > 0 ? (
                <div className="lg:col-span-2">
                  <EvaluationSourceTimingPanel detail={props.detail} reports={evaluationRowTimingReports} />
                </div>
              ) : null}
              {props.detail.batchTranslations.length > 0 ? (
                <div className="lg:col-span-2">
                  <BatchTranslationsDetail items={props.detail.batchTranslations} />
                </div>
              ) : (
                <div className="lg:col-span-2">
                  <JobDetailPanel title="Bản tiếng Anh" value={props.detail.translation?.englishText ?? 'Không tìm thấy bản tiếng Anh cho tác vụ này.'} />
                </div>
              )}
              {approvalResults.length > 0 ? (
                <div className="lg:col-span-2">
                  <ApprovalResultsDetail
                    items={approvalResults}
                    batchTranslations={props.detail.batchTranslations}
                    approveRequested={!detailEvaluateOnly}
                  />
                </div>
              ) : null}
            </div>
          ) : props.activeTab === 'scores' ? (
            <ScoresDetail scores={props.detail.scores} options={props.detail.options} />
          ) : props.activeTab === 'rag' ? (
            <div className="grid gap-3 lg:grid-cols-2">
              <div className="lg:col-span-2">
                <JobDetailPanel title="Tình trạng nguồn RAG" value={ragSourceHealth ?? 'Chưa ghi nhận tình trạng nguồn RAG.'} />
              </div>
              <div className="lg:col-span-2">
                <JobDetailPanel title="Thời gian chấm điểm" value={evaluationTiming ?? 'Chưa ghi nhận thời gian chấm điểm.'} />
              </div>
              <div className="lg:col-span-2">
                <EvaluationSourceTimingPanel detail={props.detail} reports={evaluationRowTimingReports} />
              </div>
              <JobDetailPanel title="Chỉ mục từ điển" value={dictionaryIndex ?? 'Không có trạng thái chỉ mục từ điển.'} />
              <JobDetailPanel title="Thông tin nguồn" value={contextPack?.sourceMeta ?? 'Không có'} />
              <JobDetailPanel title="Quy tắc định dạng" value={contextPack?.formatRules ?? 'Không có'} />
              <JobDetailPanel title="Thuật ngữ khóa" value={contextPack?.glossaryText ?? 'Không có'} />
              <JobDetailPanel title="Bộ nhớ đã duyệt" value={contextPack?.approvedMemory ?? 'Không có'} />
              <JobDetailPanel title="Ngữ cảnh từ điển" value={contextPack?.dictionaryContext ?? 'Không có'} />
              <JobDetailPanel title="Bộ nhớ ứng viên" value={contextPack?.candidateMemory ?? 'Không có'} />
              <JobDetailPanel title="Ngữ cảnh đại từ" value={contextPack?.pronounContext ?? 'Không có'} />
            </div>
          ) : (
            <div className="grid gap-3 lg:grid-cols-2">
              <JobDetailPanel title="Tác vụ" value={props.detail.job} />
              <JobDetailPanel title="Dữ liệu đầu vào" value={props.detail.job.data} />
              <JobDetailPanel title="Tiến độ" value={props.detail.job.progress} />
              <JobDetailPanel title="Giá trị trả về" value={props.detail.job.returnValue} />
              <div className="lg:col-span-2">
                <JobDetailPanel title="JSON chi tiết đầy đủ" value={props.detail} />
              </div>
            </div>
          )}
        </div>
      </div>
    </ModalDialog>
  );
}

function BatchTranslationsDetail(props: {
  items: OpsJobDetail['batchTranslations'];
}) {
  return (
    <div className="rounded-lg border border-border bg-card p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-xs font-black uppercase tracking-[0.16em] text-muted-foreground">Các dòng trong lô</div>
          <div className="mt-1 text-sm font-semibold text-foreground">
            {props.items.length.toLocaleString('vi-VN')} bản dịch trong tác vụ này
          </div>
        </div>
      </div>
      <div className="mt-3 space-y-2">
        {props.items.map((item) => (
          <div key={item.translationId} className="rounded-lg border border-border bg-background p-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="font-mono text-xs font-black text-muted-foreground">#{item.translationId}</div>
                <div className="mt-1 text-sm font-bold text-foreground">
                  {item.translation?.instanceId ?? 'Không rõ instance'}
                </div>
                <div className="mt-1 line-clamp-2 text-xs leading-5 text-muted-foreground">
                  {item.translation?.englishText ?? 'Không tìm thấy bản tiếng Anh cho mục này trong lô.'}
                </div>
              </div>
              <Link
                href={item.workspaceHref}
                className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg border border-border bg-secondary px-3 py-1.5 text-xs font-bold text-secondary-foreground transition hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Mở
              </Link>
            </div>
            {item.generatedText ? (
              <div className="mt-2 line-clamp-3 whitespace-pre-wrap rounded-lg border border-border bg-card px-3 py-2 text-xs leading-5 text-foreground/80">
                {item.generatedText}
              </div>
            ) : null}
            {item.validationWarnings.length > 0 ? (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {item.validationWarnings.map((warning) => (
                  <RiskBadge key={warning} label={warning} />
                ))}
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

function ApprovalResultsDetail(props: {
  items: EvaluationApprovalResult[];
  batchTranslations: OpsJobDetail['batchTranslations'];
  approveRequested: boolean;
}) {
  const workspaceHrefByTranslationId = new Map(
    props.batchTranslations.map((item) => [item.translationId, item.workspaceHref])
  );
  const needsAttention = props.items.filter((item) =>
    props.approveRequested ? item.approvalStatus !== 'approved' : item.approvalStatus === 'blocked'
  );
  return (
    <div className="rounded-lg border border-border bg-card p-3">
      <div className="text-xs font-black uppercase tracking-[0.16em] text-muted-foreground">
        {props.approveRequested ? 'Kết quả duyệt sau chấm điểm' : 'Kết quả chỉ chấm điểm'}
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {props.items.map((item) => {
          const workspaceHref =
            workspaceHrefByTranslationId.get(item.translationId) ??
            buildWorkspaceFocusHref({ translationId: item.translationId });
          const displayStatus =
            !props.approveRequested && item.approvalStatus === 'skipped'
              ? 'Đã chấm điểm'
              : { approved: 'Đã duyệt', blocked: 'Bị chặn', skipped: 'Bỏ qua' }[item.approvalStatus];
          return (
            <Link
              key={`${item.translationId}:${item.approvalStatus}`}
              href={workspaceHref}
              className={cn(
                'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-black transition hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                item.approvalStatus === 'approved'
                  ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700'
                  : item.approvalStatus === 'blocked'
                    ? 'border-amber-500/25 bg-amber-500/10 text-amber-800'
                    : props.approveRequested
                      ? 'border-border bg-muted text-muted-foreground'
                      : 'border-blue-500/25 bg-blue-500/10 text-blue-700'
              )}
            >
              #{item.translationId} {displayStatus}
              <ExternalLink className="h-3 w-3" />
            </Link>
          );
        })}
      </div>
      {needsAttention.length > 0 ? (
        <div className="mt-3 space-y-2">
          {needsAttention.map((item) => {
            const workspaceHref =
              workspaceHrefByTranslationId.get(item.translationId) ??
              buildWorkspaceFocusHref({ translationId: item.translationId });
            return (
              <div
                key={item.translationId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-900"
              >
                <span>
                  #{item.translationId}: {item.blockedReason ?? (item.approvalStatus === 'blocked' ? 'Bị chặn bởi bộ kiểm tra chấm điểm.' : props.approveRequested ? 'Worker chấm điểm đã bỏ qua.' : 'Chỉ chấm điểm; lượt chạy này không yêu cầu duyệt.')}
                </span>
                <Link
                  href={workspaceHref}
                  className="inline-flex min-h-9 items-center gap-1 rounded-md border border-amber-700/20 bg-background/70 px-2 py-1 font-black text-amber-900 transition hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Mở
                  <ExternalLink className="h-3 w-3" />
                </Link>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function ScoresDetail(props: {
  scores: OpsJobDetail['scores'];
  options: OpsJobDetail['options'];
}) {
  if (props.scores.length === 0) {
    return (
      <div className="grid gap-3">
        <div className="rounded-lg border border-border bg-card px-4 py-4 text-sm text-muted-foreground">
          Tác vụ này chưa có điểm AI nào được lưu. Vẫn có thể sao chép các phương án bên dưới làm ngữ cảnh nguồn.
        </div>
        {props.options.map((option) => (
          <JobDetailPanel
            key={option.optionKey}
            title={`${option.optionKey} - ${option.sourceLabel}`}
            value={option.suggestedText}
          />
        ))}
      </div>
    );
  }

  const notScoredCount = props.scores.filter(isOpsScoreNotScored).length;
  const scoredCount = props.scores.length - notScoredCount;

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs font-bold text-muted-foreground">
        Đã chấm điểm {scoredCount}, chưa chấm điểm {notScoredCount}
      </div>
      {props.scores.map((score) => (
        <div key={`${score.optionKey ?? score.text}:${score.rank}`} className="rounded-lg border border-border bg-card p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-xs font-black text-muted-foreground">
                Hạng #{score.rank}
              </span>
              <span className={cn(
                'rounded-full border px-2 py-0.5 text-xs font-black',
                isOpsScoreNotScored(score)
                  ? 'border-slate-300 bg-slate-100 text-slate-700'
                  : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700'
              )}>
                {formatOpsScoreLabel(score)}
              </span>
              {score.isRecommended ? (
                <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-xs font-black text-amber-800">
                  Đề xuất
                </span>
              ) : null}
              {score.optionKey ? (
                <span className="rounded-full border border-blue-500/25 bg-blue-500/10 px-2 py-0.5 text-xs font-black text-blue-700">
                  {score.optionKey}
                </span>
              ) : null}
            </div>
            <div className="text-xs font-semibold text-muted-foreground">{score.sourceLabel ?? score.source ?? 'Không rõ nguồn'}</div>
          </div>

          <div className="mt-3 whitespace-pre-wrap break-words rounded-lg border border-border bg-background p-3 text-sm font-semibold text-foreground">
            {score.text}
          </div>
          {isOpsScoreNotScored(score) ? (
            <div className="mt-3 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-900">
              <span className="font-black">{formatNotScoredCategory(score.notScoredReasonCategory)}:</span>{' '}
              {score.notScoredReason ?? score.qualityFallbackReason ?? score.llmFallbackReason ?? 'Bộ chấm điểm không trả về điểm dùng được.'}
            </div>
          ) : null}

          <div className="mt-3 flex flex-wrap gap-1.5">
            {(score.riskFlags ?? []).length > 0 ? (
              (score.riskFlags ?? []).map((flag) => <RiskBadge key={flag} label={flag} />)
            ) : (
              <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-xs font-bold text-emerald-700">
                không có cờ rủi ro
              </span>
            )}
            {score.languageStatus ? <RiskBadge label={`language:${score.languageStatus}`} /> : null}
            {score.formatStatus ? <RiskBadge label={`format:${score.formatStatus}`} /> : null}
          </div>

          {(score.groundingWarnings ?? []).length > 0 ? (
            <div className="mt-3 rounded-lg border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-800">
              Cảnh báo đối chiếu nguồn: {(score.groundingWarnings ?? []).join(', ')}
            </div>
          ) : null}

          {score.autoApproveBlockedReason ? (
            <div className="mt-3 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-800">
              {score.autoApproveBlockedReason}
            </div>
          ) : null}

          <div className="mt-3">
            <JobDetailPanel
              title="Thời gian chấm điểm"
              value={{
                contextBuild: formatDuration(score.contextBuildMs),
                ollamaQueueWait: formatDuration(score.ollamaQueueWaitMs),
                llmEvaluation: formatDuration(score.llmEvalMs),
                parse: formatDuration(score.parseMs),
                retry: formatDuration(score.retryMs),
                finalize: formatDuration(score.finalizeMs),
                total: formatDuration(score.totalMs),
                mode: score.evaluationMode ?? 'unknown',
                taskId: score.evaluationJobId ?? 'unknown',
                taskName: score.evaluationJobName ?? 'unknown',
                taskQueuedAt: score.evaluationJobCreatedAt ?? 'unknown',
                runCircuitKey: score.evaluationRunCircuitKey ?? 'none',
                thinking: score.thinkingEnabled === true ? 'enabled' : score.thinkingEnabled === false ? 'disabled' : 'unknown',
                llmAttemptCount: score.llmAttemptCount ?? 0,
                llmScoredOptionCount: score.llmScoredOptionCount ?? 0,
                deterministicScoredOptionCount: score.deterministicScoredOptionCount ?? 0,
                missingLlmOptionCount: score.missingLlmOptionCount ?? 0,
                fallbackReason: score.llmFallbackReason ?? 'None',
                deepEvaluateReason: score.deepEvaluateReason ?? 'None',
              }}
            />
          </div>

          <div className="mt-3 grid gap-3 lg:grid-cols-2">
            <JobDetailPanel title="Lập luận" value={score.reasoning} />
            <JobDetailPanel title="Tiêu chí chấm" value={score.rubric ?? 'Chưa ghi nhận tiêu chí chấm.'} />
          </div>
        </div>
      ))}
    </div>
  );
}

function DetailField(props: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-card p-3">
      <div className="text-xs font-black uppercase tracking-[0.16em] text-muted-foreground">{props.label}</div>
      <div className="mt-2 break-words text-sm font-semibold text-foreground">{props.value}</div>
    </div>
  );
}

function RiskBadge(props: { label: string }) {
  const risky = !props.label.includes('pass') && !props.label.includes('vietnamese');
  return (
    <span
      className={cn(
        'rounded-full border px-2 py-0.5 text-xs font-bold',
        risky
          ? 'border-amber-500/25 bg-amber-500/10 text-amber-800'
          : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700'
      )}
    >
      {props.label}
    </span>
  );
}
