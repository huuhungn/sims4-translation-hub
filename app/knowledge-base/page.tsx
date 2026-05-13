'use client';

import { useState, useEffect, useRef } from 'react';
import { Play, Square, RefreshCcw, Database, Server, Cpu, Layers, Activity, TerminalSquare, CheckCircle2, XCircle, AlertTriangle, Info } from 'lucide-react';
import { AdminPageShell } from '@/components/admin/AdminPageShell';

export default function KnowledgeBasePage() {
  const [stats, setStats] = useState({ total: 0, pending: 0 });
  const [isRunning, setIsRunning] = useState(false);
  const [progress, setProgress] = useState<{
    processed: number;
    failed: number;
    target: number;
    rate: string;
    etaSeconds: string;
  } | null>(null);
  const [logs, setLogs] = useState<{msg: string, type: 'info' | 'success' | 'error' | 'warning' | 'progress', time: string}[]>([]);
  const eventSourceRef = useRef<EventSource | null>(null);
  const logsEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    logsEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs]);

  const addLog = (msg: string, type: 'info' | 'success' | 'error' | 'warning' | 'progress' = 'info') => {
    const time = new Date().toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
    setLogs(prev => [...prev, { msg, type, time }].slice(-100));
  };

  useEffect(() => {
    // Connect to the stream when the component mounts
    const sse = new EventSource('/api/etl/embed');
    eventSourceRef.current = sse;

    sse.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);

        if (data.type === 'idle') {
          setStats({ total: data.total, pending: data.pending });
          setIsRunning(false);
        }
        else if (data.type === 'init') {
          setIsRunning(true);
          setStats({ total: data.total, pending: data.pending });
          setProgress({ processed: 0, failed: 0, target: data.pending, rate: '0', etaSeconds: '0' });
          addLog(`Index matrix established. Target workload: ${data.pending} unmapped entities.`, 'info');
          addLog(`Commencing batch tensor generation...`, 'info');
        }
        else if (data.type === 'progress') {
          setIsRunning(true);
          setProgress({
            processed: data.processed,
            failed: data.failed,
            target: data.target,
            rate: data.rate,
            etaSeconds: data.etaSeconds,
          });

          if (data.processed % 100 === 0 || data.processed === data.target) {
            addLog(`SYMMETRY SYNC: [${data.processed}/${data.target}] vectors formed | Throughput: ${data.rate}/s | ETA: ${data.etaSeconds}s`, 'progress');
          }
        }
        else if (data.type === 'done') {
          addLog(`COGNITIVE CORE UPDATED. Sync protocol finalized.`, 'success');
          if (data.message) {
            addLog(data.message, 'success');
          } else {
            addLog(`Metrics: ${data.processed} vectors generated. ${data.failed} faults. Operation time: ${data.duration}s.`, 'success');
          }
          setIsRunning(false);
        }
        else if (data.type === 'error') {
          addLog(`CRITICAL FAULT: ${data.message}`, 'error');
          setIsRunning(false);
        }
      } catch (e) {
        console.error('Error parsing SSE data', e);
      }
    };

    sse.onerror = (err) => {
      console.error('SSE Error:', err);
      // Don't log this heavily as it might just be the dev server restarting
    };

    return () => {
      sse.close();
    };
  }, []);

  const startEmbedding = async () => {
    if (isRunning) return;
    setLogs([]);
    addLog('System initialized. Preparing semantic knowledge bridge...', 'info');
    addLog('Connecting to Ollama embed engine (qwen3-embedding)...', 'info');
    try {
      await fetch('/api/etl/embed?action=start&batchSize=10');
    } catch {
      addLog('Failed to dispatch start command.', 'error');
    }
  };

  const stopEmbedding = async () => {
    addLog('ABORT SEQUENCE INITIATED. Pipeline halted by operator.', 'warning');
    try {
      await fetch('/api/etl/embed?action=stop');
    } catch {
      addLog('Failed to dispatch stop command.', 'error');
    }
  };

  const percentage = progress && progress.target > 0
    ? Math.min(100, Math.round((progress.processed / progress.target) * 100))
    : 0;

  return (
    <AdminPageShell className="bg-[#F4F7F9]">
      {/* Sims 4 Themed Header */}
      <div className="mb-8 rounded-3xl bg-white p-8 shadow-[0_8px_30px_rgb(0,134,206,0.08)] border border-[#E5F0F6]">
        <div className="flex flex-col gap-2">
          <div className="text-xs font-black uppercase tracking-[0.2em] text-[#0086CE]">System Module</div>
          <h1 className="text-4xl font-black tracking-tight text-[#0F445B]">Knowledge Base Sync</h1>
          <p className="max-w-2xl text-base font-medium text-[#4A6B7C]">
            Continuously inject game tuning nodes and wiki encyclopedias into the semantic vector engine to expand the AI&apos;s understanding.
          </p>
        </div>
      </div>

      <div className="grid gap-8 lg:grid-cols-12">

        {/* Left Column: Control Panel */}
        <div className="flex flex-col gap-6 lg:col-span-4">

          {/* Main Status Card */}
          <div className="overflow-hidden rounded-3xl border border-[#E5F0F6] bg-white p-8 shadow-[0_8px_30px_rgb(0,0,0,0.04)]">
            <div className="flex items-center gap-4 mb-8">
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-[#00A1FF] to-[#0086CE] shadow-[0_8px_16px_rgb(0,134,206,0.25)]">
                <Database className="h-8 w-8 text-white" />
              </div>
              <div>
                <h2 className="text-2xl font-black tracking-tight text-[#0F445B]">Vector Core</h2>
                <p className="text-sm font-bold text-[#648496]">RAG Ingestion Engine</p>
              </div>
            </div>

            <div className="space-y-6">

              <div className="rounded-2xl border-2 border-[#F0F6F9] bg-[#F8FAFC] p-6">
                <div className="flex items-center justify-between mb-5">
                  <div className="flex items-center gap-2">
                    <Layers className="h-5 w-5 text-[#0086CE]" />
                    <span className="text-sm font-black text-[#4A6B7C]">Pending Nodes</span>
                  </div>
                  <span className="text-4xl font-black tracking-tighter text-[#0F445B]">
                    {stats.pending || (progress?.target ?? '--')}
                  </span>
                </div>

                <div className="relative h-5 w-full overflow-hidden rounded-full bg-[#E2E8F0] shadow-inner">
                  <div
                    className="absolute left-0 top-0 h-full rounded-full bg-gradient-to-r from-[#88D946] to-[#7DCC3B] transition-all duration-500 ease-out shadow-[inset_0_-2px_4px_rgba(0,0,0,0.15)]"
                    style={{ width: `${percentage}%` }}
                  >
                    {isRunning && (
                      <div className="absolute inset-0 w-full animate-[shimmer_2s_infinite] bg-gradient-to-r from-transparent via-white/40 to-transparent" />
                    )}
                  </div>
                </div>

                <div className="mt-4 flex justify-between text-sm font-black uppercase tracking-wider">
                  <span className="text-[#648496]">{progress?.processed ?? 0} Ingested</span>
                  <span className="text-[#7DCC3B] drop-shadow-sm">{percentage}%</span>
                </div>
              </div>

              {/* Live Telemetry Data */}
              <div className={`grid grid-cols-2 gap-4 transition-all duration-500 ${progress && isRunning ? 'opacity-100 translate-y-0' : 'opacity-40 translate-y-2'}`}>
                <div className="rounded-2xl border border-[#E5F0F6] bg-white p-5 shadow-sm">
                  <div className="mb-2 flex items-center gap-2 text-xs font-black uppercase tracking-wider text-[#648496]">
                    <Activity className="h-4 w-4 text-[#0086CE]" /> Speed
                  </div>
                  <div className="font-mono text-2xl font-black tracking-tight text-[#0F445B]">
                    {progress?.rate || '0.0'}<span className="text-sm font-bold text-[#94A3B8]">/s</span>
                  </div>
                </div>
                <div className="rounded-2xl border border-[#E5F0F6] bg-white p-5 shadow-sm">
                   <div className="mb-2 flex items-center gap-2 text-xs font-black uppercase tracking-wider text-[#648496]">
                    <RefreshCcw className="h-4 w-4 text-[#0086CE]" /> ETA
                  </div>
                  <div className="font-mono text-2xl font-black tracking-tight text-[#0F445B]">
                    {progress?.etaSeconds || '0'}<span className="text-sm font-bold text-[#94A3B8]">s</span>
                  </div>
                </div>
              </div>

              {/* Action Button - Sims 4 Plumbob Green or Alert Red */}
              <div className="pt-4">
                {!isRunning ? (
                  <button
                    onClick={startEmbedding}
                    className="group relative flex w-full items-center justify-center gap-3 rounded-2xl bg-[#7DCC3B] px-6 py-5 text-xl font-black text-white shadow-[0_6px_0_#5DA62B] transition-all hover:-translate-y-1 hover:bg-[#8CDA4F] active:translate-y-[4px] active:shadow-[0_2px_0_#5DA62B]"
                  >
                    <Play className="h-6 w-6 fill-current" />
                    <span>Engage Sync</span>
                  </button>
                ) : (
                  <button
                    onClick={stopEmbedding}
                    className="group relative flex w-full items-center justify-center gap-3 rounded-2xl bg-[#EF4444] px-6 py-5 text-xl font-black text-white shadow-[0_6px_0_#B91C1C] transition-all hover:-translate-y-1 hover:bg-[#F87171] active:translate-y-[4px] active:shadow-[0_2px_0_#B91C1C]"
                  >
                    <Square className="h-6 w-6 fill-current" />
                    <span>Halt Execution</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Info Card */}
          <div className="rounded-3xl border border-[#BDE0F5] bg-[#EAF5FC] p-6 shadow-sm">
            <h3 className="mb-3 flex items-center gap-2 text-sm font-black uppercase tracking-wider text-[#0086CE]">
              <Server className="h-5 w-5" /> System Note
            </h3>
            <p className="text-sm font-medium leading-relaxed text-[#0F445B]">
              This process utilizes the local Ollama instance to generate dense vector embeddings. High CPU/GPU utilization is expected. The server will continue running the batch if disconnected.
            </p>
          </div>

        </div>

        {/* Right Column: Console / Terminal View - Bright Sims 4 Theme */}
        <div className="group flex h-[680px] flex-col overflow-hidden rounded-3xl border border-[#E5F0F6] bg-white shadow-[0_12px_40px_rgb(0,134,206,0.06)] lg:col-span-8">

          {/* Terminal Header */}
          <div className="flex items-center justify-between border-b border-[#E5F0F6] bg-[#F8FAFC] px-6 py-5">
            <div className="flex items-center gap-4">
              <div className="flex gap-2">
                <div className="h-3.5 w-3.5 rounded-full bg-[#EF4444] shadow-sm" />
                <div className="h-3.5 w-3.5 rounded-full bg-[#F59E0B] shadow-sm" />
                <div className="h-3.5 w-3.5 rounded-full bg-[#7DCC3B] shadow-sm" />
              </div>
              <div className="ml-4 flex items-center gap-2 rounded-xl bg-white border border-[#E2E8F0] px-4 py-1.5 shadow-sm">
                <TerminalSquare className="h-4 w-4 text-[#0086CE]" />
                <span className="font-mono text-xs font-black tracking-wider text-[#0F445B] uppercase">Knowledge_Core_Log</span>
              </div>
            </div>

            <div className="flex items-center gap-4">
              {isRunning && (
                <div className="flex items-center gap-2 rounded-full bg-[#EEF9E6] px-3 py-1 border border-[#D5F0C2]">
                  <span className="relative flex h-2.5 w-2.5">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#7DCC3B] opacity-75"></span>
                    <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[#7DCC3B]"></span>
                  </span>
                  <span className="text-[11px] font-black uppercase tracking-widest text-[#5DA62B]">Live</span>
                </div>
              )}
              <Cpu className={`h-5 w-5 text-[#0086CE] ${isRunning ? 'animate-pulse' : 'opacity-40'}`} />
            </div>
          </div>

          {/* Terminal Output */}
          <div className="flex-1 overflow-y-auto p-6 font-mono text-[14px] leading-relaxed tracking-tight text-[#334155] bg-[#FDFDFD]">
            {logs.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center text-[#0086CE] opacity-40">
                <TerminalSquare className="mb-4 h-16 w-16" />
                <p className="font-black text-lg tracking-tight">System standing by.</p>
                <p className="font-medium mt-2">Awaiting command to engage sync protocol.</p>
              </div>
            ) : (
              <div className="space-y-3 pb-4">
                {logs.map((log, i) => {

                  let Icon = Info;
                  let iconColor = 'text-[#0086CE]';
                  let bgColor = 'bg-white';
                  let textColor = 'text-[#334155]';
                  let borderColor = 'border-[#E2E8F0]';

                  if (log.type === 'error') {
                    Icon = XCircle;
                    iconColor = 'text-[#EF4444]';
                    bgColor = 'bg-[#FEF2F2]';
                    textColor = 'text-[#991B1B] font-bold';
                    borderColor = 'border-[#FECACA]';
                  } else if (log.type === 'warning') {
                    Icon = AlertTriangle;
                    iconColor = 'text-[#F59E0B]';
                    bgColor = 'bg-[#FFFBEB]';
                    textColor = 'text-[#B45309] font-bold';
                    borderColor = 'border-[#FDE68A]';
                  } else if (log.type === 'success') {
                    Icon = CheckCircle2;
                    iconColor = 'text-[#7DCC3B]';
                    bgColor = 'bg-[#F4FCEE]';
                    textColor = 'text-[#4D8B21] font-bold';
                    borderColor = 'border-[#D9F2C7]';
                  } else if (log.type === 'progress') {
                    iconColor = 'text-[#0086CE]';
                    bgColor = 'bg-[#F0F9FF]';
                    textColor = 'text-[#0F445B]';
                    borderColor = 'border-[#BAE6FD]';
                  }

                  return (
                    <div key={i} className={`flex gap-4 p-3 rounded-2xl border ${bgColor} ${borderColor} transition-all duration-200`}>
                      <div className="flex flex-col items-center gap-1 shrink-0 pt-0.5">
                        <Icon className={`h-5 w-5 ${iconColor}`} />
                        <span className="text-[10px] font-bold text-[#94A3B8] tracking-tighter">{log.time}</span>
                      </div>
                      <div className={`flex-1 pt-0.5 ${textColor}`}>
                        {log.msg}
                      </div>
                    </div>
                  );
                })}
                {isRunning && (
                  <div className="flex gap-4 p-3 rounded-2xl border border-transparent">
                     <div className="flex flex-col items-center gap-1 shrink-0 pt-0.5 opacity-50">
                        <Activity className="h-5 w-5 text-[#0086CE]" />
                     </div>
                     <div className="flex-1 pt-1">
                        <span className="w-2.5 h-4 bg-[#0086CE] animate-pulse inline-block rounded-sm" />
                     </div>
                  </div>
                )}
                <div ref={logsEndRef} />
              </div>
            )}
          </div>
        </div>
      </div>
    </AdminPageShell>
  );
}
