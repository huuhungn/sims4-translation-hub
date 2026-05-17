'use client';

import Image from 'next/image';
import React, { useEffect, useState } from 'react';
import {
  CalendarDays,
  ExternalLink,
  PackageOpen,
  RefreshCw,
  Search,
  ArrowLeft,
  Info,
  Trash2,
  PlusCircle,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import type { SimsPackType } from '@/db/schema';

type UnmappedDlc = {
  id: number;
  steamAppId: number;
  name: string;
  releaseDate: string | null;
  headerImage: string | null;
  lastSeenAt: string;
};

type ApiResponse = {
  success: boolean;
  data?: UnmappedDlc[];
  error?: { message?: string };
};

type ApiMutationResponse = {
  success: boolean;
  data?: unknown;
  error?: { message?: string };
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatDate(value: string | null): string {
  if (!value) return 'Unknown';
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return value;
  return `${MONTHS[month - 1]} ${day}, ${year}`;
}

export function UnmappedDlcsExplorer() {
  const [dlcs, setDlcs] = useState<UnmappedDlc[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [mappingDlc, setMappingDlc] = useState<UnmappedDlc | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);

  const fetchDlcs = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/packs/unmapped', { cache: 'no-store' });
      const payload = (await response.json().catch(() => null)) as ApiResponse | null;
      if (!response.ok || !payload?.success || !payload.data) {
        throw new Error(payload?.error?.message || `Failed to fetch (HTTP ${response.status})`);
      }
      setDlcs(payload.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load unmapped DLCs');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      void fetchDlcs();
    }, 0);

    return () => window.clearTimeout(timeout);
  }, []);

  const handleDelete = async (id: number) => {
    if (!window.confirm('Delete this unmapped DLC record? It will reappear if found in future syncs.')) return;
    try {
      setIsProcessing(true);
      const res = await fetch(`/api/packs/unmapped/${id}`, { method: 'DELETE' });
      const payload = (await res.json().catch(() => null)) as ApiMutationResponse | null;
      if (!res.ok || payload?.success === false) {
        throw new Error(payload?.error?.message || `Failed to delete (HTTP ${res.status})`);
      }
      setDlcs((prev) => prev.filter((d) => d.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleMapSubmit = async (packCode: string, name: string, releaseDate: string, packType: SimsPackType) => {
    if (!mappingDlc) return;
    try {
      setIsProcessing(true);
      const res = await fetch(`/api/packs/unmapped/${mappingDlc.id}/map`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ packCode, name, releaseDate, packType }),
      });
      const payload = (await res.json().catch(() => null)) as ApiMutationResponse | null;
      if (!res.ok || !payload?.success) {
        throw new Error(payload?.error?.message || `Failed to map DLC (HTTP ${res.status})`);
      }

      setDlcs((prev) => prev.filter((d) => d.id !== mappingDlc.id));
      setMappingDlc(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Map failed');
    } finally {
      setIsProcessing(false);
    }
  };

  const filteredDlcs = dlcs.filter((dlc) =>
    dlc.name.toLowerCase().includes(query.toLowerCase()) ||
    String(dlc.steamAppId).includes(query)
  );

  return (
    <div className="min-h-screen bg-background p-5 md:p-8 lg:p-10">
      <div className="mx-auto max-w-7xl space-y-7">
        <header className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
          <div>
            <Link
              href="/packs"
              className="inline-flex items-center gap-2 text-sm font-black uppercase tracking-widest text-muted-foreground hover:text-foreground transition-colors"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to Catalog
            </Link>
            <h1 className="mt-4 text-4xl font-black tracking-tighter text-foreground md:text-5xl">
              Unmapped Steam DLCs
            </h1>
            <p className="mt-3 max-w-2xl text-base leading-relaxed text-muted-foreground">
              Items found on Steam that don&apos;t match any known pack code in the EA registry.
              Use this list to identify new Kits or Stuff Packs that need to be added to the reference logic.
            </p>
          </div>
          <button
            onClick={() => void fetchDlcs()}
            disabled={isLoading}
            className="inline-flex h-12 items-center gap-2 rounded-2xl bg-primary px-6 text-sm font-black text-primary-foreground shadow-xl shadow-primary/15 transition hover:bg-primary/90 disabled:opacity-50"
          >
            <RefreshCw className={cn('h-4 w-4', isLoading && 'animate-spin')} />
            Refresh List
          </button>
        </header>

        <section className="rounded-[2.5rem] border border-border bg-card/60 p-2 shadow-2xl shadow-foreground/5 backdrop-blur-xl">
          <div className="relative">
            <Search className="pointer-events-none absolute left-6 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by name or Steam App ID..."
              className="h-16 w-full rounded-[2rem] border-none bg-transparent pl-14 pr-6 text-lg font-bold text-foreground outline-none placeholder:text-muted-foreground focus:ring-0"
            />
          </div>
        </section>

        {error && (
          <div className="rounded-3xl border border-badge-rose-border bg-badge-rose p-6 text-sm font-bold text-badge-rose-foreground">
            {error}
          </div>
        )}

        {isLoading ? (
          <div className="flex min-h-[400px] flex-col items-center justify-center gap-4">
            <RefreshCw className="h-10 w-10 animate-spin text-primary" />
            <p className="text-sm font-black uppercase tracking-widest text-muted-foreground">Loading Steam Data...</p>
          </div>
        ) : filteredDlcs.length === 0 ? (
          <section className="flex min-h-[400px] flex-col items-center justify-center rounded-[3rem] border-2 border-dashed border-border bg-card/40 text-center p-12">
            <div className="rounded-3xl bg-muted p-6 text-muted-foreground">
              <PackageOpen className="h-12 w-12" />
            </div>
            <h2 className="mt-6 text-2xl font-black tracking-tight text-foreground">No unmapped items found</h2>
            <p className="mt-2 max-w-md text-muted-foreground">
              {query ? 'Try a different search term.' : 'Everything from Steam is currently matched to a pack code!'}
            </p>
          </section>
        ) : (
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {filteredDlcs.map((dlc) => (
              <DlcCard
                key={dlc.id}
                dlc={dlc}
                onDelete={() => void handleDelete(dlc.id)}
                onMap={() => setMappingDlc(dlc)}
                disabled={isProcessing}
              />
            ))}
          </div>
        )}

        {mappingDlc && (
          <MapDlcModal
            dlc={mappingDlc}
            onClose={() => setMappingDlc(null)}
            onSubmit={(code, name, date, type) => void handleMapSubmit(code, name, date, type)}
            isSaving={isProcessing}
          />
        )}

        <div className="rounded-3xl border border-blue-200 bg-blue-50 p-6 flex gap-4 items-start">
          <Info className="h-6 w-6 text-blue-700 shrink-0 mt-0.5" />
          <div className="space-y-2">
            <h4 className="font-black text-blue-900 uppercase tracking-wider text-xs">Why is this useful?</h4>
            <p className="text-sm leading-relaxed text-blue-800 font-medium opacity-90">
              When EA releases a new Kit or Pack, Steam adds it before we can update the internal registry.
              This UI helps you see exactly what Steam is sending so you can add the correct name and Steam App ID to
              <code className="mx-1 rounded bg-blue-700/10 px-1.5 py-0.5 font-bold text-blue-900">data/pack-overrides.json</code> or update the registry in
              <code className="mx-1 rounded bg-blue-700/10 px-1.5 py-0.5 font-bold text-blue-900">lib/sims-reference.ts</code>.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

function DlcCard({
  dlc,
  onDelete,
  onMap,
  disabled,
}: {
  dlc: UnmappedDlc;
  onDelete: () => void;
  onMap: () => void;
  disabled: boolean;
}) {
  return (
    <article className="group overflow-hidden rounded-[2.5rem] border border-border bg-card shadow-sm transition-all duration-500 hover:-translate-y-2 hover:shadow-2xl hover:shadow-foreground/10">
      <div className="relative h-40 overflow-hidden bg-muted">
        {dlc.headerImage ? (
          <Image
            src={dlc.headerImage}
            alt={dlc.name}
            fill
            sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw"
            className="object-cover opacity-80 transition-transform duration-700 group-hover:scale-110 group-hover:opacity-100"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-muted text-foreground/70">
            <PackageOpen className="h-10 w-10" />
          </div>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-slate-900/55 via-transparent to-transparent" />
        <a
          href={`https://store.steampowered.com/app/${dlc.steamAppId}`}
          target="_blank"
          rel="noreferrer"
          className="absolute right-4 top-4 rounded-full border border-slate-900/10 bg-white/90 p-2.5 text-slate-800 shadow-sm backdrop-blur-md transition hover:bg-white"
        >
          <ExternalLink className="h-4 w-4" />
        </a>
      </div>
      <div className="p-6">
        <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground">
          <span className="rounded-md border border-border px-2 py-0.5">ID: {dlc.steamAppId}</span>
          {dlc.releaseDate && (
             <span className="flex items-center gap-1">
               <CalendarDays className="h-3 w-3" />
               {formatDate(dlc.releaseDate)}
             </span>
          )}
        </div>
        <h3 className="mt-3 text-lg font-black leading-tight tracking-tight text-foreground group-hover:text-sky-600 transition-colors line-clamp-2">
          {dlc.name}
        </h3>
        <div className="mt-6 flex items-center justify-between border-t border-border pt-4 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
           <span>Last seen: {new Date(dlc.lastSeenAt).toLocaleDateString()}</span>
           <div className="flex gap-2">
             <button
               type="button"
               onClick={onDelete}
               disabled={disabled}
               className="rounded border border-badge-rose-border bg-badge-rose px-2 py-1 text-badge-rose-foreground hover:bg-badge-rose/20 disabled:opacity-50"
               title="Delete"
             >
               <Trash2 className="h-3.5 w-3.5" />
             </button>
             <button
               type="button"
               onClick={onMap}
               disabled={disabled}
               className="rounded border border-badge-blue-border bg-badge-blue px-2 py-1 text-badge-blue-foreground hover:bg-badge-blue/20 disabled:opacity-50 flex items-center gap-1"
               title="Add to Packs"
             >
               <PlusCircle className="h-3.5 w-3.5" />
               Map
             </button>
           </div>
        </div>
      </div>
    </article>
  );
}

function MapDlcModal({
  dlc,
  onClose,
  onSubmit,
  isSaving,
}: {
  dlc: UnmappedDlc;
  onClose: () => void;
  onSubmit: (packCode: string, name: string, releaseDate: string, packType: SimsPackType) => void;
  isSaving: boolean;
}) {
  const [packCode, setPackCode] = useState('');
  const [name, setName] = useState(dlc.name);
  const [releaseDate, setReleaseDate] = useState(dlc.releaseDate || '');
  const [packType, setPackType] = useState<SimsPackType>('kit');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (packCode) onSubmit(packCode, name, releaseDate, packType);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/45 p-4 backdrop-blur-sm" role="dialog" aria-modal="true">
      <form onSubmit={handleSubmit} className="w-full max-w-md overflow-hidden rounded-[2rem] border border-border bg-card shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-border p-6">
          <div>
            <div className="text-xs font-black uppercase tracking-[0.22em] text-muted-foreground">Map to Pack Catalog</div>
            <h2 className="mt-2 text-xl font-black tracking-tight text-foreground line-clamp-1" title={dlc.name}>{dlc.name}</h2>
          </div>
          <button type="button" onClick={onClose} className="rounded-full border border-border p-2 text-muted-foreground transition hover:bg-muted hover:text-foreground">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="grid gap-4 p-6">
          <label className="space-y-2">
            <span className="text-xs font-black uppercase tracking-[0.18em] text-muted-foreground">Pack Code</span>
            <input
              value={packCode}
              onChange={(e) => setPackCode(e.target.value.toUpperCase())}
              placeholder="e.g. SP83"
              required
              className="h-11 w-full rounded-xl border border-border px-3 text-sm font-bold outline-none focus:border-ring focus:ring-4 focus:ring-ring/30"
            />
          </label>
          <label className="space-y-2">
            <span className="text-xs font-black uppercase tracking-[0.18em] text-muted-foreground">Display Name</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Wonderland Playroom Kit"
              required
              className="h-11 w-full rounded-xl border border-border px-3 text-sm font-bold outline-none focus:border-ring focus:ring-4 focus:ring-ring/30"
            />
          </label>
          <label className="space-y-2">
            <span className="text-xs font-black uppercase tracking-[0.18em] text-muted-foreground">Release Date</span>
            <input
              type="date"
              value={releaseDate}
              onChange={(e) => setReleaseDate(e.target.value)}
              className="h-11 w-full rounded-xl border border-border px-3 text-sm font-bold outline-none focus:border-ring focus:ring-4 focus:ring-ring/30"
            />
          </label>
          <label className="space-y-2">
            <span className="text-xs font-black uppercase tracking-[0.18em] text-muted-foreground">Pack Type</span>
            <select
              value={packType}
              onChange={(e) => setPackType(e.target.value as SimsPackType)}
              className="h-11 w-full rounded-xl border border-border px-3 text-sm font-bold outline-none focus:border-ring focus:ring-4 focus:ring-ring/30"
            >
              <option value="expansion">Expansion</option>
              <option value="game_pack">Game Pack</option>
              <option value="stuff_pack">Stuff Pack</option>
              <option value="kit">Kit</option>
              <option value="creator_kit">Creator Kit</option>
              <option value="extra_content">Extra Content</option>
            </select>
          </label>
        </div>
        <div className="flex items-center justify-end gap-3 border-t border-border bg-muted p-5">
          <button type="button" onClick={onClose} className="rounded-xl border border-border bg-card px-5 py-2.5 text-sm font-black text-foreground/70 hover:bg-muted">Cancel</button>
          <button type="submit" disabled={isSaving || !packCode} className="rounded-xl bg-primary px-5 py-2.5 text-sm font-black text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
            {isSaving ? 'Mapping...' : 'Add to Catalog'}
          </button>
        </div>
      </form>
    </div>
  );
}
