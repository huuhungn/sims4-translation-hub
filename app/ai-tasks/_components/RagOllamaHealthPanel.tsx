'use client';

import Link from 'next/link';
import { Activity, Bot, ExternalLink, Loader2, RefreshCcw } from 'lucide-react';
import { cn } from '@/lib/utils';
import { buildWorkspaceFocusHref } from '@/lib/workspace-url';
import {
  formatDate,
  formatLatency,
  formatPercent,
  formatProviderName,
  formatProviderOrder,
  formatSourceName,
  formatTimingSourceList,
  getHealthStatusTone,
  getHighestP95Entry,
  getTopCountEntry,
} from '../_lib/job-format';
import type {
  ChatProviderSetting,
  RagHealthStatus,
  RagOllamaHealthReport,
  RagOllamaWarmupSnapshot,
} from '../_lib/types';

export function RagOllamaHealthPanel(props: {
  health: RagOllamaHealthReport | null;
  loading: boolean;
  error: string | null;
  warmupLoading: boolean;
  lastWarmup: RagOllamaWarmupSnapshot | null;
  chatProviderSwitching: ChatProviderSetting | null;
  onRefresh: () => void;
  onWarmup: () => void;
  onSetChatProvider: (provider: ChatProviderSetting) => void;
  onOpenJob: (jobId: string) => void;
}) {
  const evaluationDiagnostics = props.health?.evaluationDiagnostics;
  const retrievalTraceDiagnostics = props.health?.retrievalTraceDiagnostics;
  const chat = props.health?.ollamaChat;
  const embed = props.health?.ollama;
  const topEvaluationTimeout = evaluationDiagnostics?.timeoutSourceLeader
    ? [evaluationDiagnostics.timeoutSourceLeader.source, evaluationDiagnostics.timeoutSourceLeader.count] as const
    : getTopCountEntry(evaluationDiagnostics?.timeoutCounts);
  const topTraceTimeout = getTopCountEntry(retrievalTraceDiagnostics?.timeoutCounts);
  const topLatency =
    getHighestP95Entry(evaluationDiagnostics?.sourceLatency) ??
    getHighestP95Entry(retrievalTraceDiagnostics?.sourceLatency);
  const cacheSources = props.health?.cacheDiagnostics?.sources ?? {};
  const cacheSourceValues = Object.values(cacheSources);
  const cacheTotal = cacheSourceValues.reduce((sum, source) => sum + (source.total ?? 0), 0);
  const cacheHits = cacheSourceValues.reduce((sum, source) => sum + (source.hits ?? 0), 0);
  const cacheHitRate = cacheTotal > 0 ? cacheHits / cacheTotal : null;
  const approvedMemoryCache = cacheSources.approved_memory;
  const dictionaryCache = cacheSources.dictionary_vector_lexical;
  const rerankCache = cacheSources.cross_encoder_rerank;
  const slowestRows = evaluationDiagnostics?.slowestRows ?? [];
  const activeChatProvider = chat?.activeProvider ?? null;
  const canUseNineRouter = chat?.nineRouter?.configured === true;
  const activeChatModel = chat?.chatModel;
  const providerOrderText = formatProviderOrder(chat?.providerOrder);
  const rerankModel = props.health?.ragQuality?.rerank.modelName ?? 'Chưa báo cáo';
  const rerankFallbacks = retrievalTraceDiagnostics?.rerankFallbacks ?? 0;
  const ragProviderStatus: RagHealthStatus = embed?.ok
    ? rerankFallbacks > 0
      ? 'unknown'
      : 'ok'
    : embed
      ? 'degraded'
      : 'unknown';
  const healthSummary = topEvaluationTimeout
    ? `${formatSourceName(topEvaluationTimeout[0])}: ${topEvaluationTimeout[1]} lần quá thời gian`
    : topTraceTimeout
      ? `${formatSourceName(topTraceTimeout[0])}: ${topTraceTimeout[1]} lần trace quá thời gian`
      : 'Gần đây không có nguồn nào quá thời gian';

  return (
    <section className="rounded-xl border border-border bg-card px-4 py-4 shadow-sm">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <div className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.2em] text-blue-700">
            <Activity className="h-4 w-4" />
            Tình trạng nhà cung cấp AI
          </div>
          <p className="mt-1 text-sm font-semibold text-muted-foreground">
            Tình trạng nhà cung cấp chat và các thành phần RAG cục bộ lấy từ `/api/ai/rag-health`; chỉ để tham khảo, không thay đổi quy tắc tự động duyệt.
          </p>
          {props.health?.checkedAt ? (
            <p className="mt-1 text-xs font-semibold text-muted-foreground">
              Kiểm tra lúc {formatDate(props.health.checkedAt)}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={props.onWarmup}
            disabled={props.warmupLoading}
            className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs font-bold text-emerald-700 transition hover:bg-emerald-500/15 disabled:cursor-wait disabled:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Bot className={cn('h-4 w-4', props.warmupLoading ? 'animate-pulse' : '')} />
            Làm nóng mô hình
          </button>
          <button
            type="button"
            onClick={props.onRefresh}
            disabled={props.loading}
            className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-border bg-secondary px-3 py-2 text-xs font-bold text-secondary-foreground transition hover:bg-accent disabled:cursor-wait disabled:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <RefreshCcw className={cn('h-4 w-4', props.loading ? 'animate-spin' : '')} />
            Làm mới tình trạng
          </button>
        </div>
      </div>

      {props.error ? (
        <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-800">
          {props.error}
        </div>
      ) : null}

      <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4 2xl:grid-cols-7">
        <div className={cn('rounded-lg border px-3 py-3', getHealthStatusTone(chat?.status, chat?.ok))}>
          <div className="text-[11px] font-black uppercase tracking-[0.14em] opacity-80">Nhà cung cấp chat</div>
          <div className="mt-1 truncate text-sm font-black">{formatProviderName(activeChatProvider)}</div>
          <div className="mt-1 text-xs font-semibold">
            {chat ? `${activeChatModel ?? 'Không rõ mô hình'} | ${chat.status.replace(/_/g, ' ')} | ${formatLatency(chat.latencyMs)}` : 'Chưa tải'}
          </div>
          <div className="mt-1 line-clamp-2 text-[11px] font-semibold opacity-85">
            Thứ tự: {providerOrderText}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {(['9router', 'ollama'] as const).map((provider) => {
              const active = activeChatProvider === provider;
              const switching = props.chatProviderSwitching === provider;
              const disabled = Boolean(props.chatProviderSwitching) || active || (provider === '9router' && !canUseNineRouter);
              return (
                <button
                  key={provider}
                  type="button"
                  onClick={() => props.onSetChatProvider(provider)}
                  disabled={disabled}
                  className={cn(
                    'inline-flex min-h-8 cursor-pointer items-center justify-center rounded-md border px-2 py-1 text-[11px] font-black transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60',
                    active
                      ? 'border-current bg-white/40 text-current'
                      : 'border-current/25 bg-white/20 hover:bg-white/35'
                  )}
                  title={provider === '9router' ? 'Dùng 9Router để chat/chấm điểm/dịch, dự phòng bằng Ollama' : 'Chỉ dùng Ollama cục bộ để chat/chấm điểm/dịch'}
                >
                  {switching ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
                  {formatProviderName(provider)}
                </button>
              );
            })}
          </div>
          {chat?.nineRouter ? (
            <div className="mt-1 line-clamp-2 text-[11px] font-semibold opacity-85">
              9Router: {chat.nineRouter.configured
                ? `${chat.nineRouter.modelName} | ${chat.nineRouter.status.replace(/_/g, ' ')} | ${formatLatency(chat.nineRouter.latencyMs)} | lượt ${chat.nineRouter.slots?.active ?? 0}/${chat.nineRouter.slots?.maxConcurrent ?? 1}, đang chờ ${chat.nineRouter.slots?.waiting ?? 0} | rpm ${chat.nineRouter.slots?.requestsPerMinute ?? 30}/${chat.nineRouter.slots?.windowSeconds ?? 60}s`
                : 'chưa cấu hình'}
            </div>
          ) : null}
          {chat?.openModel && chat.providerOrder?.includes('openmodel') ? (
            <div className="mt-1 line-clamp-2 text-[11px] font-semibold opacity-85">
              OpenModel: {chat.openModel.configured
                ? `${chat.openModel.modelName} | ${chat.openModel.status.replace(/_/g, ' ')} | ${formatLatency(chat.openModel.latencyMs)} | lượt ${chat.openModel.slots?.active ?? 0}/${chat.openModel.slots?.maxConcurrent ?? 1}, đang chờ ${chat.openModel.slots?.waiting ?? 0} | rpm ${chat.openModel.slots?.requestsPerMinute ?? 9}/${chat.openModel.slots?.windowSeconds ?? 60}s`
                : 'chưa cấu hình'}
            </div>
          ) : null}
          {chat?.loadedModelStatus ? (
            <div className="mt-1 text-[11px] font-semibold opacity-85">
              Mô hình đã nạp: {chat.loadedModelStatus.replace(/_/g, ' ')} | lượt cục bộ {chat.localChatSlots?.active ?? 0}/{chat.localChatSlots?.maxConcurrent ?? 1}, đang chờ {chat.localChatSlots?.waiting ?? 0}
            </div>
          ) : null}
          {chat?.usesDedicatedEvaluationModel ? (
            <div className="mt-1 line-clamp-2 text-[11px] font-semibold opacity-85">
              Mô hình chấm điểm riêng; chat chung dùng {chat.generalChatModel}.
            </div>
          ) : (
            <div className="mt-1 line-clamp-2 text-[11px] font-semibold opacity-85">
              Giống mô hình chat chung.
            </div>
          )}
          {chat?.skippedReason || chat?.error ? (
            <div className="mt-1 line-clamp-2 text-[11px] font-semibold opacity-85">{chat.skippedReason ?? chat.error}</div>
          ) : null}
        </div>
        <div className={cn('rounded-lg border px-3 py-3', getHealthStatusTone(ragProviderStatus))}>
          <div className="text-[11px] font-black uppercase tracking-[0.14em] opacity-80">Nhà cung cấp RAG</div>
          <div className="mt-1 truncate text-sm font-black">Ollama</div>
          <div className="mt-1 text-xs font-semibold">
            Embed: {embed?.embeddingModel ?? 'Đang kiểm tra…'}
          </div>
          <div className="mt-1 line-clamp-2 text-[11px] font-semibold opacity-85">
            Rerank: {rerankModel}
          </div>
          <div className="mt-1 text-[11px] font-semibold opacity-85">
            Kiểm tra nhanh embedding: {embed ? (embed.embeddingSmokeTest ? 'đạt' : 'thất bại') : 'chưa tải'} | rerank dự phòng {rerankFallbacks.toLocaleString('vi-VN')}
          </div>
          <div className="mt-1 text-[11px] font-semibold opacity-85">
            Lượt RAG {embed?.ragSlots?.active ?? 0}/{embed?.ragSlots?.maxConcurrent ?? 1}, đang chờ {embed?.ragSlots?.waiting ?? 0}
          </div>
        </div>
        <div className={cn('rounded-lg border px-3 py-3', embed ? getHealthStatusTone(embed.ok ? 'ok' : 'degraded', embed.ok) : getHealthStatusTone('unknown'))}>
          <div className="text-[11px] font-black uppercase tracking-[0.14em] opacity-80">Mô hình embedding</div>
          <div className="mt-1 truncate text-sm font-black">{embed?.embeddingModel ?? 'Đang kiểm tra…'}</div>
          <div className="mt-1 text-xs font-semibold">
            {embed ? `${embed.ok ? 'ổn' : 'suy giảm'} | ${formatLatency(embed.latencyMs)} | số chiều ${embed.observedEmbeddingDimensions ?? '-'} / ${embed.expectedEmbeddingDimensions}` : 'Chưa tải'}
          </div>
          {embed?.error ? <div className="mt-1 line-clamp-2 text-[11px] font-semibold opacity-85">{embed.error}</div> : null}
        </div>
        <div className="rounded-lg border border-border bg-muted/30 px-3 py-3">
          <div className="text-[11px] font-black uppercase tracking-[0.14em] text-muted-foreground">Chấm điểm gần đây</div>
          <div className="mt-1 text-sm font-black text-foreground">
            {(evaluationDiagnostics?.recentJobCount ?? 0).toLocaleString('vi-VN')} tác vụ
          </div>
          <div className="mt-1 text-xs font-semibold text-muted-foreground">
            {(evaluationDiagnostics?.fallbackRows ?? 0).toLocaleString('vi-VN')} dòng dự phòng | {(evaluationDiagnostics?.rowTimeoutRows ?? 0).toLocaleString('vi-VN')} dòng quá thời gian
          </div>
          <div className="mt-1 text-[11px] font-semibold text-muted-foreground">
            Hàng đợi: {evaluationDiagnostics?.evaluationQueue?.active ?? evaluationDiagnostics?.queueHealth.active ?? 0} đang chạy, {evaluationDiagnostics?.evaluationQueue?.waiting ?? evaluationDiagnostics?.queueHealth.waiting ?? 0} đang chờ | lượt cục bộ {evaluationDiagnostics?.localChatSlots?.active ?? 0}/{evaluationDiagnostics?.localChatSlots?.maxConcurrent ?? 1}
          </div>
          <div className="mt-1 text-[11px] font-semibold text-muted-foreground">
            Dự phòng chất lượng: {(evaluationDiagnostics?.qualityFallbackRows ?? 0).toLocaleString('vi-VN')} | Dự phòng độ trễ: {(evaluationDiagnostics?.latencyFallbackRows ?? 0).toLocaleString('vi-VN')}
          </div>
          <div className="mt-1 text-[11px] font-semibold text-muted-foreground">
            Bỏ qua bộ nhớ đã duyệt: {(evaluationDiagnostics?.approvedMemorySkippedRows ?? 0).toLocaleString('vi-VN')}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-muted/30 px-3 py-3">
          <div className="text-[11px] font-black uppercase tracking-[0.14em] text-muted-foreground">Nguồn quá thời gian nhiều nhất</div>
          <div className="mt-1 truncate text-sm font-black text-foreground">{healthSummary}</div>
          <div className="mt-1 text-xs font-semibold text-muted-foreground">
            Rerank dự phòng trong trace: {(retrievalTraceDiagnostics?.rerankFallbacks ?? 0).toLocaleString('vi-VN')}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-muted/30 px-3 py-3">
          <div className="text-[11px] font-black uppercase tracking-[0.14em] text-muted-foreground">Độ trễ nguồn p95</div>
          <div className="mt-1 truncate text-sm font-black text-foreground">
            {topLatency ? `${formatSourceName(topLatency[0])}: ${formatLatency(topLatency[1].p95Ms)}` : 'Chưa có mẫu'}
          </div>
          <div className="mt-1 text-xs font-semibold text-muted-foreground">
            {topLatency ? `${topLatency[1].samples.toLocaleString('vi-VN')} mẫu` : 'Chạy chấm điểm để thu thập mẫu'}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-muted/30 px-3 py-3">
          <div className="text-[11px] font-black uppercase tracking-[0.14em] text-muted-foreground">Tỉ lệ trúng cache</div>
          <div className="mt-1 text-sm font-black text-foreground">
            {formatPercent(cacheHitRate)}
          </div>
          <div className="mt-1 text-xs font-semibold text-muted-foreground">
            {cacheTotal > 0 ? `${cacheHits.toLocaleString('vi-VN')} / ${cacheTotal.toLocaleString('vi-VN')} lượt kiểm tra nguồn` : 'Chưa có mẫu cache'}
          </div>
          <div className="mt-1 space-y-0.5 text-[11px] font-semibold text-muted-foreground">
            <div>Bộ nhớ đã duyệt: {formatPercent(approvedMemoryCache?.hitRate)}</div>
            <div>Từ điển: {formatPercent(dictionaryCache?.hitRate)}</div>
            <div>Rerank: {rerankCache?.cacheable === false ? 'không cache được' : formatPercent(rerankCache?.hitRate)}</div>
          </div>
        </div>
      </div>

      {props.lastWarmup ? (
        <div className="mt-4 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-800">
          <div className="font-black uppercase tracking-[0.16em]">Lần làm nóng Ollama gần nhất</div>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
            <span>
              Chat: {formatLatency(props.lastWarmup.before.chatLatencyMs)} -&gt; {formatLatency(props.lastWarmup.after.chat.latencyMs)}
              {props.lastWarmup.after.chat.status === 'skipped_busy'
                ? ` (bỏ qua: ${props.lastWarmup.after.chat.error ?? 'đang bận'})`
                : props.lastWarmup.after.chat.ok
                  ? ''
                  : ` (${props.lastWarmup.after.chat.error ?? 'thất bại'})`}
            </span>
            <span>
              Embed: {formatLatency(props.lastWarmup.before.embedLatencyMs)} -&gt; {formatLatency(props.lastWarmup.after.embed.latencyMs)}
              {props.lastWarmup.after.embed.ok ? '' : ` (${props.lastWarmup.after.embed.error ?? 'thất bại'})`}
            </span>
            <span>Lúc {formatDate(props.lastWarmup.after.warmedAt)}</span>
          </div>
        </div>
      ) : null}

      {slowestRows.length > 0 ? (
        <div className="mt-4 rounded-lg border border-border bg-muted/20 p-3">
          <div className="mb-2 text-[11px] font-black uppercase tracking-[0.16em] text-muted-foreground">Dòng chạy chậm gần đây</div>
          <div className="grid gap-2 xl:grid-cols-2">
            {slowestRows.slice(0, 4).map((row) => (
              <div key={`${row.jobId}:${row.translationId}`} className="rounded-lg border border-border bg-background px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-mono text-xs font-black text-foreground">#{row.translationId}</div>
                  <div className="text-xs font-bold text-muted-foreground">{formatLatency(row.durationMs)}</div>
                </div>
                <div className="mt-1 text-[11px] font-semibold text-muted-foreground">
                  Chế độ: {row.evaluationMode ?? 'không rõ'} | Suy luận: {row.thinkingEnabled === true ? 'bật' : row.thinkingEnabled === false ? 'tắt' : 'không rõ'} | Dự phòng: {row.qualityFallbackReason ?? row.fallbackReason ?? 'không có'} | Quá thời gian: {formatTimingSourceList(row.timedOutSources)}
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Link
                    href={buildWorkspaceFocusHref({ translationId: row.translationId })}
                    className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-border bg-secondary px-2 py-1 text-[11px] font-bold text-secondary-foreground transition hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Không gian dịch <ExternalLink className="h-3 w-3" />
                  </Link>
                  <button
                    type="button"
                    onClick={() => props.onOpenJob(row.jobId)}
                    className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-blue-500/25 bg-blue-500/10 px-2 py-1 text-[11px] font-bold text-blue-700 transition hover:bg-blue-500/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Chi tiết tác vụ
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
