import { getTranslationStats } from '@/services/translation.service';
import { Layers, CheckCircle2, XCircle, AlertCircle, RefreshCw, BarChart3, Clock, Database } from 'lucide-react';

export const dynamic = 'force-dynamic';

export default async function DashboardPage() {
  const stats = await getTranslationStats();

  const cards = [
    { title: 'Total Entries', value: stats.total, icon: Database, color: 'text-zinc-700', bg: 'bg-white', border: 'border-zinc-200/80', shadow: 'shadow-zinc-200/50' },
    { title: 'Approved', value: stats.approved, icon: CheckCircle2, color: 'text-emerald-600', bg: 'bg-white', border: 'border-emerald-200/60', shadow: 'shadow-emerald-200/40' },
    { title: 'Rejected', value: stats.rejected, icon: XCircle, color: 'text-rose-600', bg: 'bg-white', border: 'border-rose-200/60', shadow: 'shadow-rose-200/40' },
    { title: 'Pending Eval', value: stats.pending, icon: RefreshCw, color: 'text-blue-600', bg: 'bg-white', border: 'border-blue-200/60', shadow: 'shadow-blue-200/40' },
    { title: 'Human Review', value: stats.aiGenerated + stats.needsReview, icon: AlertCircle, color: 'text-amber-600', bg: 'bg-white', border: 'border-amber-200/60', shadow: 'shadow-amber-200/40' },
  ];

  return (
    <div className="p-10 max-w-7xl mx-auto space-y-10 relative z-10">
      <header className="flex items-end justify-between border-b border-zinc-200/80 pb-6">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-zinc-900">Translation Hub</h1>
          <p className="text-zinc-500 mt-2 text-sm max-w-xl leading-relaxed font-medium">
            Monitor AI evaluation throughput, manage human-in-the-loop review queues, and optimize the localization workflow.
          </p>
        </div>
        <div className="hidden sm:flex items-center gap-2.5 px-4 py-2 bg-white rounded-full border border-zinc-200 shadow-sm text-sm font-semibold text-zinc-700">
          <div className="relative flex h-2.5 w-2.5">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500"></span>
          </div>
          System Operational
        </div>
      </header>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-5">
        {cards.map((card) => (
          <div key={card.title} className={`relative overflow-hidden rounded-2xl border ${card.border} ${card.bg} p-6 shadow-sm ${card.shadow} hover:-translate-y-1 transition-all duration-300 group`}>
            <div className="flex flex-col gap-5">
              <div className={`inline-flex items-center justify-center rounded-xl bg-zinc-50 w-12 h-12 border border-zinc-100 group-hover:scale-110 transition-transform duration-300 shadow-inner`}>
                <card.icon className={`h-6 w-6 ${card.color}`} strokeWidth={2} />
              </div>
              <div>
                <h2 className="text-4xl font-black tracking-tighter text-zinc-900 mb-1.5">
                  {card.value.toLocaleString()}
                </h2>
                <p className="text-xs font-bold text-zinc-500 uppercase tracking-widest">{card.title}</p>
              </div>
            </div>
            <div className="absolute -right-6 -bottom-6 opacity-[0.03] group-hover:opacity-[0.05] transition-opacity duration-300">
               <card.icon className="w-32 h-32" />
            </div>
          </div>
        ))}
      </div>
      
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="col-span-2 rounded-2xl border border-zinc-200/80 bg-white p-8 shadow-sm">
          <div className="flex items-center gap-3 mb-6">
            <BarChart3 className="w-5 h-5 text-zinc-400" />
            <h3 className="text-lg font-bold text-zinc-900">Pipeline Health</h3>
          </div>
          <div className="space-y-4">
            <div className="flex justify-between items-center p-5 rounded-xl bg-zinc-50/80 border border-zinc-100 hover:border-zinc-200 transition-colors">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-white rounded-lg shadow-sm border border-zinc-100">
                  <Layers className="w-5 h-5 text-blue-600" />
                </div>
                <span className="text-sm font-semibold text-zinc-700">Duplicate Groups Awaiting Processing</span>
              </div>
              <span className="font-black text-zinc-900 text-xl">{stats.duplicateGroups}</span>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-zinc-800 bg-gradient-to-br from-zinc-900 to-black p-8 shadow-xl shadow-zinc-900/20 text-white relative overflow-hidden group">
          <div className="relative z-10 flex flex-col h-full justify-between">
             <div>
               <div className="flex items-center gap-2.5 mb-5 text-blue-400">
                 <Clock className="w-5 h-5" />
                 <span className="text-xs font-bold uppercase tracking-widest">Worker Status</span>
               </div>
               <h3 className="text-3xl font-black mb-3 tracking-tight">Evaluator is Active</h3>
               <p className="text-zinc-400 text-sm font-medium leading-relaxed">
                 The BullMQ background worker is currently monitoring the Redis queue for pending translation evaluation tasks.
               </p>
             </div>
             <button className="mt-8 bg-white/10 hover:bg-white/20 text-white border border-white/10 rounded-xl px-5 py-3 text-sm font-bold transition-all duration-200 w-full text-left flex justify-between items-center group-hover:border-white/20">
               View Pipeline Logs
               <span className="group-hover:translate-x-1 transition-transform">→</span>
             </button>
          </div>
          <div className="absolute right-0 bottom-0 opacity-10 pointer-events-none translate-x-1/4 translate-y-1/4 transition-transform duration-700 group-hover:scale-110">
             <Layers className="w-64 h-64" />
          </div>
        </div>
      </div>
    </div>
  );
}
