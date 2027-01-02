'use client';

import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { AlertTriangle, CheckCircle2, FileSearch, FolderSearch, Info, RefreshCw, ShieldAlert, Sparkles, X } from 'lucide-react';
import { AdminInfoCallout } from '@/components/admin/AdminInfoCallout';
import { checkMods, type Finding, type ModFile, type ModsReport } from '@/domain/stbl/mods-check';
import { hexKey } from '@/domain/stbl/package-format';
import { cn } from '@/lib/utils';
import { describeFinding } from './finding-text';

type State =
  | { phase: 'idle'; cancelled?: boolean }
  | { phase: 'busy'; label: string; percent: number }
  /** `loose`: the files were picked one by one, so their folders are unknown */
  | { phase: 'done'; report: ModsReport; loose: boolean }
  | { phase: 'error'; message: string };

const FIRST_FINDINGS = 30;

const SEVERITY = {
  error: { label: 'Lỗi', icon: ShieldAlert, className: 'border-rose-500/25 bg-rose-500/10 text-rose-700' },
  warning: { label: 'Cảnh báo', icon: AlertTriangle, className: 'border-amber-500/25 bg-amber-500/10 text-amber-800' },
  info: { label: 'Ghi chú', icon: Info, className: 'border-border bg-muted text-muted-foreground' },
};

// React has no type for this attribute.
const FOLDER_INPUT = { webkitdirectory: '' };

const count = (value: number) => value.toLocaleString('vi-VN');

function toModFile(file: File): ModFile {
  return {
    path: file.webkitRelativePath || file.name,
    size: file.size,
    read: async (start, end) => new Uint8Array(await file.slice(start, end).arrayBuffer()),
  };
}

export function ModsCheckPage() {
  const [state, setState] = useState<State>({ phase: 'idle' });
  const scanRef = useRef<AbortController | null>(null);
  const isBusy = state.phase === 'busy';

  useEffect(() => () => scanRef.current?.abort(), []);

  const scan = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = ''; // the same folder can be picked again after a fix
    if (files.length === 0) return;
    if (typeof DecompressionStream === 'undefined') {
      setState({ phase: 'error', message: 'Trình duyệt này quá cũ để đọc gói mod. Hãy cập nhật trình duyệt rồi thử lại.' });
      return;
    }

    const controller = new AbortController();
    scanRef.current = controller;
    setState({ phase: 'busy', label: 'Đang đọc các gói…', percent: 0 });
    try {
      const report = await checkMods(files.map(toModFile), {
        signal: controller.signal,
        onProgress: (phase, done, total) => {
          if (controller.signal.aborted) return;
          const label = phase === 'read' ? 'Đang đọc các gói…' : 'Đang so với mod gốc…';
          const percent = Math.round((done * 100) / total);
          // Thousands of files: render only when the bar moves.
          setState((current) => (current.phase === 'busy' && current.label === label && current.percent === percent ? current : { phase: 'busy', label, percent }));
        },
      });
      setState({ phase: 'done', report, loose: files.every((file) => !file.webkitRelativePath) });
    } catch (error) {
      if (controller.signal.aborted) return;
      console.error(error);
      setState({ phase: 'error', message: 'Không kiểm tra được thư mục này. Hãy tải lại trang rồi thử lại.' });
    }
  };

  const cancel = () => {
    scanRef.current?.abort();
    setState({ phase: 'idle', cancelled: true });
  };

  return (
    <div className="min-h-screen bg-background px-4 py-4 text-foreground md:px-6">
      <div className="mx-auto max-w-5xl space-y-5">
        <section className="overflow-hidden rounded-2xl border border-border bg-card p-6 shadow-sm md:p-7">
          <div className="inline-flex items-center gap-2 rounded-full border border-sky-500/25 bg-sky-500/10 px-4 py-2 text-xs font-black uppercase tracking-[0.2em] text-sky-700">
            <Sparkles className="h-4 w-4" /> Kiểm tra Mods
          </div>
          <h1 className="mt-5 text-3xl font-black tracking-tight text-foreground md:text-4xl">Tìm bản dịch hỏng, trùng hoặc che nhau</h1>
          <p className="mt-3 max-w-2xl text-base leading-7 text-muted-foreground">
            Chọn thư mục Mods của The Sims 4 để xem gói tiếng Việt nào không hiện đúng trong game và cách sửa.
          </p>
        </section>

        <AdminInfoCallout title="Không tải gì lên mạng" tone="slate" className="text-foreground/80">
          Tệp được đọc ngay trong trình duyệt và không rời khỏi máy, dù trình duyệt có thể hỏi bằng chữ &quot;tải lên&quot;. Trang chỉ đọc, không sửa, dời hay xóa tệp nào.
        </AdminInfoCallout>

        <section className="space-y-5 rounded-2xl border border-border bg-card p-6 shadow-sm">
          <p className="sr-only" role="status">{statusText(state)}</p>

          <div className={cn('space-y-3', isBusy && 'opacity-60')}>
            <label className={cn(
              'flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-border bg-muted/30 px-6 py-10 text-center transition focus-within:ring-2 focus-within:ring-sky-500',
              isBusy ? 'cursor-not-allowed' : 'cursor-pointer hover:border-sky-400 hover:bg-sky-50/30',
            )}>
              <input {...FOLDER_INPUT} type="file" multiple disabled={isBusy} className="sr-only" onChange={(event) => void scan(event)} />
              <span className="rounded-xl bg-muted p-3"><FolderSearch className="h-7 w-7 text-muted-foreground" aria-hidden /></span>
              <span className="text-sm font-bold text-foreground">Chọn thư mục Mods</span>
              <span className="text-xs font-semibold text-muted-foreground">Thường ở Documents\Electronic Arts\The Sims 4\Mods</span>
            </label>
            <label className={cn(
              'flex min-h-11 items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-center text-sm font-bold text-muted-foreground transition focus-within:ring-2 focus-within:ring-sky-500',
              isBusy ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-muted hover:text-foreground',
            )}>
              <input type="file" multiple disabled={isBusy} className="sr-only" onChange={(event) => void scan(event)} />
              <FileSearch className="h-4 w-4 shrink-0" aria-hidden /> Không chọn được thư mục? Chọn các tệp .package
            </label>
          </div>

          {state.phase === 'idle' && (
            <p className="text-center text-sm font-semibold text-muted-foreground">
              {state.cancelled ? 'Đã hủy. Chọn lại thư mục để kiểm tra từ đầu.' : 'Chưa có kết quả. Thư mục lớn có thể mất vài phút.'}
            </p>
          )}

          {state.phase === 'busy' && (
            <div className="space-y-3">
              <div
                role="progressbar"
                aria-label="Tiến độ kiểm tra"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={state.percent}
                className="h-2.5 w-full overflow-hidden rounded-full bg-muted"
              >
                <div className="h-full rounded-full bg-sky-500 transition-all duration-300 ease-out" style={{ width: `${state.percent}%` }} />
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="flex items-center gap-2 text-xs font-bold text-muted-foreground">
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden /> {state.label} <span className="tabular-nums text-foreground">{state.percent}%</span>
                </span>
                <button type="button" onClick={cancel} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-sm font-black text-muted-foreground transition hover:bg-muted hover:text-foreground">
                  <X className="h-4 w-4" aria-hidden /> Hủy
                </button>
              </div>
            </div>
          )}

          {state.phase === 'error' && (
            <div role="alert" className="flex items-start gap-3 rounded-xl border border-rose-500/25 bg-rose-500/10 p-4">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-700" aria-hidden />
              <p className="text-sm font-bold text-rose-700">{state.message}</p>
            </div>
          )}
        </section>

        {state.phase === 'done' && <Results report={state.report} loose={state.loose} />}

        <AdminInfoCallout title="Giới hạn" tone="slate" className="text-foreground/80">
          Trang chỉ xem bảng chữ tiếng Anh trong tệp .package, là nơi bản Việt hóa thay vào. Chưa xét tệp .ts4script, các ngôn ngữ khác và tệp nằm quá sâu nên game không nạp. Thứ tự ưu tiên tính theo tên thư mục, tên tệp và tệp Resource.cfg trong thư mục Mods; với hai tệp nằm ở hai độ sâu khác nhau, hai thư mục có tên kiểu mod và mod 2, hoặc tên khác nhau ở dấu _ hay dấu ngoặc, trang chỉ đoán và ghi rõ là chưa chắc.
        </AdminInfoCallout>
      </div>
    </div>
  );
}

function statusText(state: State): string {
  if (state.phase === 'busy') return state.label;
  if (state.phase === 'done') return `Kiểm tra xong. ${resultTitle(state.report)}`;
  return state.phase === 'idle' && state.cancelled ? 'Đã hủy.' : '';
}

function resultTitle({ packages, vietnamesePackages, findings }: ModsReport): string {
  if (packages === 0) return 'Không có tệp .package nào ở đây';
  if (findings.length > 0) return `Tìm thấy ${count(findings.length)} điều cần xem`;
  return vietnamesePackages === 0 ? 'Không có gói tiếng Việt nào ở đây' : 'Không thấy vấn đề nào';
}

function Results({ report, loose }: { report: ModsReport; loose: boolean }) {
  const [showAll, setShowAll] = useState(false);
  const { findings } = report;
  const clean = findings.length === 0 && report.vietnamesePackages > 0 && report.modsFolder !== undefined;
  const visible = showAll ? findings : findings.slice(0, FIRST_FINDINGS);

  return (
    <section className="space-y-4 rounded-2xl border border-border bg-card p-4 shadow-sm md:p-6">
      <div className="flex items-start gap-3">
        {clean && <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-700" aria-hidden />}
        <div className="min-w-0">
          <h2 className="text-lg font-black text-foreground">{resultTitle(report)}</h2>
          <p className="mt-1 text-sm font-semibold text-muted-foreground">
            {report.packages === 0
              ? 'Hãy chọn đúng thư mục Mods của The Sims 4.'
              : `Đã xem ${count(report.packages)} tệp .package${report.modsFolder?.includes('/') ? ` trong ${report.modsFolder}` : ''}, có ${count(report.vietnamesePackages)} gói tiếng Việt với ${count(report.vietnameseStrings)} câu.`}
          </p>
          {!report.modsFolder && report.packages > 0 && (
            <p className="mt-1 text-sm font-semibold text-amber-800">
              {loose
                ? 'Bạn chọn từng tệp nên trang không biết thư mục chứa chúng. Tệp nào được game ưu tiên chỉ tính theo tên tệp, còn mod gốc hay bản dịch bạn chưa chọn thì không được xét.'
                : 'Thư mục này không phải Mods, nên kết quả có thể thiếu: mod gốc hay bản dịch khác nằm ngoài thư mục này không được xét. Hãy chọn cả thư mục Mods.'}
            </p>
          )}
        </div>
      </div>

      {findings.length > 0 && (
        <ul className="space-y-3">
          {visible.map((finding, index) => <FindingCard key={index} finding={finding} />)}
        </ul>
      )}
      {visible.length < findings.length && (
        <button type="button" onClick={() => setShowAll(true)} className="min-h-11 w-full rounded-xl border border-border bg-card px-4 py-2.5 text-sm font-black text-muted-foreground transition hover:bg-muted hover:text-foreground">
          Hiện tất cả {count(findings.length)} mục
        </button>
      )}
    </section>
  );
}

function FindingCard({ finding }: { finding: Finding }) {
  const text = describeFinding(finding);
  const { label, icon: Icon, className } = SEVERITY[finding.severity];
  const pair = finding.kind === 'broken' ? null : finding;
  // The only text of a missing key is the original's.
  const [firstLabel, secondLabel] = finding.kind === 'missing' ? [text.otherLabel, ''] : [text.fileLabel, text.otherLabel];

  return (
    <li className="space-y-3 rounded-xl border border-border bg-background p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn('inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-black', className)}>
          <Icon className="h-3.5 w-3.5" aria-hidden /> {label}
        </span>
        <h3 className="text-sm font-black text-foreground">{text.title}</h3>
      </div>
      <dl className="space-y-1 text-sm">
        <FileRow label={text.fileLabel} path={finding.file} />
        {pair && <FileRow label={text.otherLabel} path={pair.other} />}
      </dl>
      <p className="text-sm leading-6 text-foreground [overflow-wrap:anywhere]">{text.what}</p>
      <p className="text-sm leading-6 text-foreground"><span className="font-black">Cách sửa:</span> {text.fix}</p>
      {pair && pair.samples.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer py-1 font-bold text-muted-foreground hover:text-foreground">Xem {pair.samples.length} câu mẫu</summary>
          <ul className="mt-2 space-y-2">
            {pair.samples.map((sample) => (
              <li key={sample.key} className="rounded-lg bg-muted/50 px-3 py-2 [overflow-wrap:anywhere]">
                <code className="text-xs font-bold text-muted-foreground">{hexKey(sample.key)}</code>
                <p className="line-clamp-3"><span className="font-semibold text-muted-foreground">{sample.otherText === undefined && finding.kind !== 'missing' ? 'Chữ' : firstLabel}:</span> {sample.text}</p>
                {sample.otherText !== undefined && (
                  <p className="line-clamp-3"><span className="font-semibold text-muted-foreground">{secondLabel}:</span> {sample.otherText}</p>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

function FileRow({ label, path }: { label: string; path: string }) {
  return (
    <div className="flex flex-col gap-x-3 sm:flex-row">
      <dt className="shrink-0 font-semibold text-muted-foreground sm:w-28">{label}</dt>
      <dd className="min-w-0 font-bold text-foreground [overflow-wrap:anywhere]">{path}</dd>
    </div>
  );
}
