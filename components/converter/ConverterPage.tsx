'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRightLeft, CheckCircle2, Download, FileSpreadsheet, FileCode2,
  RefreshCw, Upload, AlertTriangle, X, Sparkles, FileCheck, RotateCcw,
} from 'lucide-react';
import { AdminInfoCallout } from '@/components/admin/AdminInfoCallout';
import { AdminWorkflowSteps, type AdminWorkflowStep } from '@/components/admin/AdminWorkflowSteps';
import { cn } from '@/lib/utils';

// ---------------------------------------------------------------------------
// Types & Constants
// ---------------------------------------------------------------------------
type Direction = 'excel-to-xml' | 'xml-to-excel';
type Phase = 'idle' | 'uploading' | 'processing' | 'done' | 'error';

type ConvertResult = {
  blobUrl: string;
  filename: string;
  fileSize: number;
  rowCount: number;
};

const DIRECTION_META: Record<Direction, { inputLabel: string; outputLabel: string; accept: string; icon: React.ElementType }> = {
  'excel-to-xml': { inputLabel: 'Excel / CSV', outputLabel: 'STBL XML', accept: '.xlsx,.csv', icon: FileSpreadsheet },
  'xml-to-excel': { inputLabel: 'STBL XML', outputLabel: 'Excel (.xlsx)', accept: '.xml', icon: FileCode2 },
};

const LS_KEY = 'sims4hub-converter-direction';

const PROCESSING_MESSAGES = [
  'Reading file contents...',
  'Parsing data structure...',
  'Extracting translation strings...',
  'Normalizing instance IDs...',
  'Building output file...',
  'Finalizing conversion...',
  'Almost there...',
];

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

// ---------------------------------------------------------------------------
// XHR helper: gives us onUploadProgress that fetch() does not support.
// ---------------------------------------------------------------------------
function xhrPost(
  url: string,
  body: FormData,
  onUploadProgress: (pct: number) => void,
  signal?: AbortSignal,
): Promise<{ blob: Blob; headers: Record<string, string>; status: number }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.responseType = 'blob';

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onUploadProgress(Math.round((e.loaded * 100) / e.total));
    };

    xhr.onload = () => {
      const headers: Record<string, string> = {};
      ['content-disposition', 'x-row-count'].forEach((h) => {
        const v = xhr.getResponseHeader(h);
        if (v) headers[h] = v;
      });
      resolve({ blob: xhr.response as Blob, headers, status: xhr.status });
    };

    xhr.onerror = () => reject(new TypeError('Network error: connection dropped.'));
    xhr.ontimeout = () => reject(new TypeError('Request timed out.'));

    if (signal) {
      signal.addEventListener('abort', () => { xhr.abort(); reject(new DOMException('Aborted', 'AbortError')); });
    }

    xhr.send(body);
  });
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------
export function ConverterPage() {
  const [direction, setDirection] = useState<Direction>('excel-to-xml');
  const [phase, setPhase] = useState<Phase>('idle');
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [statusText, setStatusText] = useState('');
  const [result, setResult] = useState<ConvertResult | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const blobUrlRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const processingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const msgIndexRef = useRef(0);

  // --- Cleanup helpers ---
  const revokeBlobUrl = useCallback(() => {
    if (blobUrlRef.current) { URL.revokeObjectURL(blobUrlRef.current); blobUrlRef.current = null; }
  }, []);

  const clearProcessingTimer = useCallback(() => {
    if (processingTimerRef.current) { clearInterval(processingTimerRef.current); processingTimerRef.current = null; }
  }, []);

  useEffect(() => () => { revokeBlobUrl(); clearProcessingTimer(); }, [revokeBlobUrl, clearProcessingTimer]);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      const saved = localStorage.getItem(LS_KEY) as Direction | null;
      if (saved && DIRECTION_META[saved]) setDirection(saved);
    }, 0);

    return () => window.clearTimeout(timeout);
  }, []);

  // --- Simulated processing progress (50% -> 95%) with rotating messages ---
  const startProcessingSimulation = useCallback(() => {
    msgIndexRef.current = 0;
    setStatusText(PROCESSING_MESSAGES[0]);
    let simProgress = 50;

    processingTimerRef.current = setInterval(() => {
      simProgress += Math.random() * 3 + 0.5;
      if (simProgress > 95) simProgress = 95;
      setProgress(Math.round(simProgress));

      msgIndexRef.current += 1;
      const msgIdx = Math.floor(msgIndexRef.current / 2) % PROCESSING_MESSAGES.length;
      setStatusText(PROCESSING_MESSAGES[msgIdx]);
    }, 2000);
  }, []);

  // --- Actions ---
  const switchDirection = () => {
    const next: Direction = direction === 'excel-to-xml' ? 'xml-to-excel' : 'excel-to-xml';
    setDirection(next); localStorage.setItem(LS_KEY, next); reset();
  };

  const reset = () => {
    revokeBlobUrl(); clearProcessingTimer();
    abortRef.current?.abort();
    setFile(null); setPhase('idle'); setError(null); setProgress(0); setResult(null); setStatusText('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleFile = useCallback((f: File | null) => {
    if (!f) return;
    setFile(f); setError(null); setPhase('idle'); setResult(null);
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault(); e.currentTarget.classList.remove('ring-2', 'ring-sky-500');
    const f = e.dataTransfer.files[0]; if (f) handleFile(f);
  }, [handleFile]);

  const triggerDownload = useCallback(() => {
    if (!result) return;
    const a = document.createElement('a');
    a.href = result.blobUrl; a.download = result.filename;
    document.body.appendChild(a); a.click(); a.remove();
  }, [result]);

  const convert = async () => {
    if (!file) return;

    if (file.size > 100 * 1024 * 1024) {
      const ok = window.confirm(
        `Large File Warning: This file is ${formatFileSize(file.size)}.\nUploads over 100 MB may fail due to Cloudflare or server timeouts.\nContinue anyway?`
      );
      if (!ok) return;
    }

    revokeBlobUrl(); clearProcessingTimer();
    setPhase('uploading'); setError(null); setProgress(0); setResult(null);
    setStatusText('Preparing upload...');

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const body = new FormData();
      body.append('file', file);
      body.append('direction', direction);

      let uploadDone = false;

      // Phase 1: real upload progress (0 -> 50%).
      const { blob, headers, status } = await xhrPost(
        '/api/converter/convert',
        body,
        (pct) => {
          setProgress(Math.round(pct * 0.5));
          setStatusText(`Uploading... ${pct}%`);
          if (pct >= 100 && !uploadDone) {
            uploadDone = true;
            setPhase('processing');
            setProgress(50);
            startProcessingSimulation();
          }
        },
        controller.signal,
      );

      // Phase 3: response received - done.
      clearProcessingTimer();

      if (status >= 400) {
        const text = await blob.text();
        let msg = `Conversion failed (HTTP ${status})`;
        try { const j = JSON.parse(text); msg = j?.error?.message ?? msg; } catch { /* use default */ }
        throw new Error(msg);
      }

      const rows = Number(headers['x-row-count'] ?? 0);
      const disposition = headers['content-disposition'] ?? '';
      const match = disposition.match(/filename="([^"]+)"/);
      const filename = match?.[1] ?? (direction === 'excel-to-xml' ? 'output.xml' : 'output.xlsx');
      const blobUrl = URL.createObjectURL(blob);
      blobUrlRef.current = blobUrl;

      setResult({ blobUrl, filename, fileSize: blob.size, rowCount: rows });
      setProgress(100);
      setPhase('done');
      setStatusText('');
    } catch (err) {
      clearProcessingTimer();
      if (err instanceof DOMException && err.name === 'AbortError') return;

      let message = 'Conversion failed.';
      if (err instanceof TypeError || (err instanceof Error && err.message.toLowerCase().includes('network'))) {
        message = 'Network Error: The connection was dropped. If you are uploading a very large file (>100 MB), it might be blocked by Cloudflare limits or server timeouts. Try using localhost or a smaller file.';
      } else if (err instanceof Error) {
        message = err.message;
      }

      setError(message); setPhase('error'); setProgress(0); setStatusText('');
    }
  };

  const meta = DIRECTION_META[direction];
  const InputIcon = DIRECTION_META['excel-to-xml'].icon;
  const OutputIcon = DIRECTION_META['xml-to-excel'].icon;
  const isBusy = phase === 'uploading' || phase === 'processing';
  const converterWorkflowSteps: AdminWorkflowStep[] = [
    {
      label: 'Select',
      description: file ? file.name : `Choose ${meta.accept.toUpperCase()}`,
      state: file ? 'done' : 'current',
    },
    {
      label: 'Upload',
      description: phase === 'uploading' ? `${progress}% uploaded` : 'Send file to converter',
      state: phase === 'uploading' ? 'current' : phase === 'processing' || phase === 'done' ? 'done' : phase === 'error' ? 'blocked' : 'pending',
    },
    {
      label: 'Normalize',
      description: 'IDs, XML, and text rules',
      state: phase === 'processing' ? 'current' : phase === 'done' ? 'done' : phase === 'error' ? 'blocked' : 'pending',
    },
    {
      label: 'Export',
      description: result ? result.filename : meta.outputLabel,
      state: phase === 'done' ? 'done' : 'pending',
    },
  ];

  return (
    <div className="min-h-screen bg-background px-4 py-4 text-foreground md:px-6">
      <div className="mx-auto max-w-5xl space-y-5">

        {/* Header */}
        <section className="overflow-hidden rounded-2xl border border-border bg-card p-6 shadow-sm md:p-7">
          <div className="inline-flex items-center gap-2 rounded-full border border-sky-500/25 bg-sky-500/10 px-4 py-2 text-xs font-black uppercase tracking-[0.2em] text-sky-700">
            <Sparkles className="h-4 w-4" /> STBL File Converter
          </div>
          <h1 className="mt-5 text-3xl font-black tracking-tight text-foreground md:text-4xl">
            Convert between Excel and STBL&nbsp;XML
          </h1>
          <p className="mt-3 max-w-xl text-base leading-7 text-muted-foreground">
            Instantly convert your translation spreadsheets to Deaderpool&apos;s STBL Editor XML format, or extract XML data back into Excel.
          </p>
          <AdminWorkflowSteps steps={converterWorkflowSteps} className="mt-5" />
        </section>

        {/* Direction Toggle */}
        <section className="rounded-2xl border border-border bg-card p-6 shadow-sm">
          <div className="flex items-center justify-center gap-4">
            <div className={cn('flex items-center gap-2 rounded-xl border px-4 py-3 text-sm font-bold transition', direction === 'excel-to-xml' ? 'border-sky-300 bg-sky-50 text-sky-800' : 'border-border bg-muted/50 text-muted-foreground')}>
              <InputIcon className="h-5 w-5" /><span>{DIRECTION_META['excel-to-xml'].inputLabel}</span>
            </div>
            <button type="button" onClick={switchDirection} disabled={isBusy} className="group inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-border bg-card p-3 text-muted-foreground shadow-sm transition hover:border-sky-400 hover:text-sky-600 hover:shadow-md disabled:opacity-50" aria-label="Switch direction" title="Switch conversion direction">
              <ArrowRightLeft className="h-5 w-5 transition-transform group-hover:rotate-180" />
            </button>
            <div className={cn('flex items-center gap-2 rounded-xl border px-4 py-3 text-sm font-bold transition', direction === 'xml-to-excel' ? 'border-sky-300 bg-sky-50 text-sky-800' : 'border-border bg-muted/50 text-muted-foreground')}>
              <OutputIcon className="h-5 w-5" /><span>{DIRECTION_META['xml-to-excel'].inputLabel}</span>
            </div>
          </div>
          <p className="mt-3 text-center text-xs font-semibold text-muted-foreground">
            Converting: <span className="font-black text-foreground">{meta.inputLabel}</span> {'->'} <span className="font-black text-foreground">{meta.outputLabel}</span>
          </p>
        </section>

        <AdminInfoCallout title="Encoding and XML rules" tone="slate">
          Converter keeps Sims tags, placeholders, and instance IDs visible for review. XML export is responsible for STBL-safe escaping; XML import decodes text back into spreadsheet rows without changing the source meaning.
        </AdminInfoCallout>

        {/* Main area */}
        <section className="space-y-5 rounded-2xl border border-border bg-card p-6 shadow-sm">

          {phase === 'done' && result ? (
            <div className="space-y-6">
              <div className="flex flex-col items-center gap-4 rounded-2xl border border-emerald-200 bg-emerald-50 px-6 py-8 text-center">
                <div className="rounded-2xl bg-emerald-100 p-4"><FileCheck className="h-10 w-10 text-emerald-600" /></div>
                <div>
                  <h3 className="text-lg font-black text-emerald-800">Conversion Successful!</h3>
                  <p className="mt-1 text-sm font-semibold text-emerald-600">
                    {result.rowCount.toLocaleString()} rows | {formatFileSize(result.fileSize)} | {result.filename}
                  </p>
                </div>
                <button type="button" onClick={triggerDownload} className="inline-flex min-h-11 items-center gap-2.5 rounded-xl bg-emerald-600 px-8 py-3 text-sm font-black text-white shadow-lg shadow-emerald-600/30 transition hover:bg-emerald-500 hover:shadow-xl active:scale-[0.98]">
                  <Download className="h-5 w-5" /> Download File
                </button>
              </div>
              <div className="flex justify-center">
                <button type="button" onClick={reset} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-5 py-2.5 text-sm font-black text-muted-foreground transition hover:bg-muted hover:text-foreground">
                  <RotateCcw className="h-4 w-4" /> Convert Another File
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Dropzone */}
              <label
                className={cn(
                  'relative flex cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed px-6 py-12 text-center transition-all duration-200',
                  file ? 'border-emerald-400/60 bg-emerald-50/50' : 'border-border bg-muted/30 hover:border-sky-400 hover:bg-sky-50/30',
                  isBusy && 'pointer-events-none opacity-60'
                )}
                onDragOver={(e) => { e.preventDefault(); e.currentTarget.classList.add('ring-2', 'ring-sky-500'); }}
                onDragLeave={(e) => { e.currentTarget.classList.remove('ring-2', 'ring-sky-500'); }}
                onDrop={handleDrop}
              >
                <input ref={fileInputRef} type="file" accept={meta.accept} className="sr-only" onChange={(e) => { handleFile(e.target.files?.[0] ?? null); e.target.value = ''; }} />
                {file ? (
                  <>
                    <div className="rounded-xl bg-emerald-100 p-3"><CheckCircle2 className="h-7 w-7 text-emerald-600" /></div>
                    <div>
                      <p className="text-sm font-black text-foreground">{file.name}</p>
                      <p className="text-xs font-semibold text-muted-foreground">{formatFileSize(file.size)} - click or drop to replace</p>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="rounded-xl bg-muted p-3"><Upload className="h-7 w-7 text-muted-foreground" /></div>
                    <div>
                      <p className="text-sm font-bold text-foreground">Click or drag a file here</p>
                      <p className="text-xs font-semibold text-muted-foreground/60">Accepts {meta.accept.replace(/\./g, '').toUpperCase()} files - max 500 MB</p>
                    </div>
                  </>
                )}
              </label>

              {/* Multi-phase progress */}
              {isBusy && (
                <div className="space-y-3">
                  {/* Phase badges */}
                  <div className="flex items-center justify-center gap-2 text-xs font-bold">
                    <span className={cn('inline-flex items-center gap-1 rounded-full px-3 py-1 transition-all', phase === 'uploading' ? 'bg-sky-100 text-sky-700 ring-2 ring-sky-400/40' : 'bg-emerald-100 text-emerald-700')}>
                      {phase === 'uploading' ? <RefreshCw className="h-3 w-3 animate-spin" /> : <CheckCircle2 className="h-3 w-3" />} Upload
                    </span>
                    <span className="text-muted-foreground">{'->'}</span>
                    <span className={cn('inline-flex items-center gap-1 rounded-full px-3 py-1 transition-all', phase === 'processing' ? 'bg-amber-100 text-amber-700 ring-2 ring-amber-400/40' : 'bg-muted text-muted-foreground')}>
                      {phase === 'processing' ? <RefreshCw className="h-3 w-3 animate-spin" /> : '2'} Process
                    </span>
                    <span className="text-muted-foreground">{'->'}</span>
                    <span className="inline-flex items-center gap-1 rounded-full px-3 py-1 bg-muted text-muted-foreground">3 Done</span>
                  </div>

                  {/* Bar */}
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
                    <div className={cn('h-full rounded-full transition-all duration-500 ease-out', phase === 'uploading' ? 'bg-sky-500' : 'bg-amber-500')} style={{ width: `${progress}%` }} />
                  </div>

                  {/* Status + % */}
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span className="text-muted-foreground">{statusText}</span>
                    <span className="tabular-nums text-foreground">{progress}%</span>
                  </div>
                </div>
              )}

              {/* Error */}
              {phase === 'error' && error && (
                <div className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4">
                  <AlertTriangle className="h-5 w-5 shrink-0 text-rose-600 mt-0.5" />
                  <p className="flex-1 text-sm font-bold text-rose-700">{error}</p>
                  <button type="button" onClick={reset} className="rounded-full p-1 text-rose-700 hover:text-rose-600"><X className="h-4 w-4" /></button>
                </div>
              )}

              {/* Actions */}
              <div className="flex items-center justify-between">
                <button type="button" onClick={reset} disabled={phase === 'idle' && !file} className="min-h-11 rounded-xl border border-border bg-card px-4 py-2.5 text-sm font-black text-muted-foreground transition hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40">Reset</button>
                <button type="button" onClick={() => void convert()} disabled={!file || isBusy} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary px-6 py-2.5 text-sm font-black text-primary-foreground shadow-lg shadow-primary/20 transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50">
                  {isBusy ? <RefreshCw className="h-4 w-4 animate-spin" /> : <ArrowRightLeft className="h-4 w-4" />}
                  {isBusy ? 'Processing...' : 'Convert Now'}
                </button>
              </div>
            </>
          )}
        </section>

        {/* Info card */}
        <section className="space-y-3 rounded-2xl border border-blue-500/20 bg-blue-500/10 p-6">
          <h4 className="text-xs font-black uppercase tracking-wider text-blue-900">How does it work?</h4>
          <div className="grid gap-3 md:grid-cols-2 text-sm font-medium leading-relaxed text-blue-800">
            <div className="space-y-1.5">
              <p className="font-black text-blue-900">Excel {'->'} XML</p>
              <p>Reads <code className="rounded bg-blue-200/50 px-1.5 py-0.5 text-xs font-bold">Key</code> and <code className="rounded bg-blue-200/50 px-1.5 py-0.5 text-xs font-bold">Translated Text</code> columns. Decimal keys are auto-converted to 8-digit hex.</p>
            </div>
            <div className="space-y-1.5">
              <p className="font-black text-blue-900">XML {'->'} Excel</p>
              <p>Extracts every <code className="rounded bg-blue-200/50 px-1.5 py-0.5 text-xs font-bold">InstanceID</code> and <code className="rounded bg-blue-200/50 px-1.5 py-0.5 text-xs font-bold">TextString</code> into a clean spreadsheet.</p>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
