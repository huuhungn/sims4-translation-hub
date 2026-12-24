import { formatNumber } from '@/lib/format-number';
import { getTranslationStats } from '@/services/translation.service';
import { Layers, CheckCircle2, XCircle, AlertCircle, RefreshCw, BarChart3, Clock, Database } from 'lucide-react';

export const dynamic = 'force-dynamic';

export default async function DashboardPage() {
  const stats = await getTranslationStats();

  const cards = [
    { title: 'Tổng số mục', value: stats.total, icon: Database, color: 'text-foreground/70' },
    { title: 'Đã duyệt', value: stats.approved, icon: CheckCircle2, color: 'text-emerald-600' },
    { title: 'Từ chối', value: stats.rejected, icon: XCircle, color: 'text-rose-600' },
    { title: 'Chờ chấm điểm', value: stats.pending, icon: RefreshCw, color: 'text-blue-600' },
    { title: 'Cần người soát', value: stats.aiGenerated + stats.needsReview, icon: AlertCircle, color: 'text-amber-600' },
  ];

  return (
    <div className="p-10 max-w-7xl mx-auto space-y-10 relative z-10">
      <header className="flex items-end justify-between border-b border-border pb-6">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-foreground">Translation Hub</h1>
          <p className="text-muted-foreground mt-2 text-sm max-w-xl leading-relaxed font-medium">
            Theo dõi tốc độ chấm điểm AI, quản lý hàng đợi soát của người dịch và tối ưu quy trình Việt hóa.
          </p>
        </div>
        <div className="hidden sm:flex items-center gap-2.5 px-4 py-2 bg-card rounded-full border border-border shadow-sm text-sm font-semibold text-foreground">
          <div className="relative flex h-2.5 w-2.5">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500"></span>
          </div>
          Hệ thống đang hoạt động
        </div>
      </header>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-5">
        {cards.map((card) => (
          <div key={card.title} className="relative overflow-hidden rounded-2xl border border-border bg-card p-6 shadow-sm hover:-translate-y-1 transition-all duration-300 group">
            <div className="flex flex-col gap-5">
              <div className="inline-flex items-center justify-center rounded-xl bg-muted w-12 h-12 border border-border group-hover:scale-110 transition-transform duration-300 shadow-inner">
                <card.icon className={`h-6 w-6 ${card.color}`} strokeWidth={2} />
              </div>
              <div>
                <h2 className="text-4xl font-black tracking-tighter text-foreground mb-1.5">
                  {formatNumber(card.value)}
                </h2>
                <p className="text-xs font-bold text-muted-foreground uppercase tracking-widest">{card.title}</p>
              </div>
            </div>
            <div className="absolute -right-6 -bottom-6 opacity-[0.03] group-hover:opacity-[0.05] transition-opacity duration-300">
               <card.icon className="w-32 h-32" />
            </div>
          </div>
        ))}
      </div>
      
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="col-span-2 rounded-2xl border border-border bg-card p-8 shadow-sm">
          <div className="flex items-center gap-3 mb-6">
            <BarChart3 className="w-5 h-5 text-muted-foreground" />
            <h3 className="text-lg font-bold text-foreground">Tình trạng quy trình</h3>
          </div>
          <div className="space-y-4">
            <div className="flex justify-between items-center p-5 rounded-xl bg-muted/80 border border-border hover:border-ring/30 transition-colors">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-card rounded-lg shadow-sm border border-border">
                  <Layers className="w-5 h-5 text-blue-600" />
                </div>
                <span className="text-sm font-semibold text-foreground/80">Nhóm trùng lặp chờ xử lý</span>
              </div>
              <span className="font-black text-foreground text-xl">{stats.duplicateGroups}</span>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-blue-500/20 bg-gradient-to-br from-blue-600/10 to-blue-900/20 p-8 shadow-xl relative overflow-hidden group">
          <div className="relative z-10 flex flex-col h-full justify-between">
             <div>
               <div className="flex items-center gap-2.5 mb-5 text-blue-600">
                 <Clock className="w-5 h-5" />
                 <span className="text-xs font-bold uppercase tracking-widest">Trạng thái worker</span>
               </div>
               <h3 className="text-3xl font-black mb-3 tracking-tight text-foreground">Bộ chấm điểm đang chạy</h3>
               <p className="text-muted-foreground text-sm font-medium leading-relaxed">
                 Worker nền BullMQ đang theo dõi hàng đợi Redis để nhận các tác vụ chấm điểm bản dịch đang chờ.
               </p>
             </div>
             <button className="mt-8 bg-primary/10 hover:bg-primary/20 text-foreground border border-primary/10 rounded-xl px-5 py-3 text-sm font-bold transition-all duration-200 w-full text-left flex justify-between items-center group-hover:border-primary/20">
               Xem log quy trình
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
