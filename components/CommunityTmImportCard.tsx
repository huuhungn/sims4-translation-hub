'use client';

import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, UploadCloud } from 'lucide-react';

type ImportResult = { parsed: number; inserted: number; skipped: number };

type ImportResponse = {
  success: boolean;
  data?: ImportResult;
  error?: { message?: string };
};

export function CommunityTmImportCard() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ fileName: string; counts: ImportResult } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleFileSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;

    setBusy(true);
    setResult(null);
    setError(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const response = await fetch('/api/community-tm/import', { method: 'POST', body: formData });
      const payload = (await response.json()) as ImportResponse;
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.error?.message || 'Import failed.');
      }
      setResult({ fileName: file.name, counts: payload.data });
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : 'Import failed.');
    } finally {
      setBusy(false);
      input.value = '';
    }
  };

  return (
    <section className="rounded-2xl border border-border bg-card p-6 shadow-sm">
      <div className="flex items-center gap-2">
        <UploadCloud className="h-5 w-5 text-muted-foreground" />
        <h2 className="text-lg font-black text-foreground">Import Sims 4 Translator file (.dct / .xml)</h2>
      </div>
      <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
        Community translations made with The Sims 4 Translator become reference suggestions in the workspace Translation
        Memory panel. They are reference only: never approved automatically, and they never overwrite existing
        translations. Importing the same file again adds nothing new.
      </p>
      <input
        type="file"
        accept=".dct,.xml"
        disabled={busy}
        onChange={handleFileSelected}
        className="mt-4 block text-sm"
      />
      {busy ? (
        <div className="mt-4 inline-flex items-center gap-2 text-sm text-blue-700">
          <Loader2 className="h-4 w-4 animate-spin" />
          Importing...
        </div>
      ) : null}
      {result ? (
        <div className="mt-4 flex items-start gap-3 rounded-2xl border border-badge-emerald-border bg-badge-emerald px-4 py-3 text-sm font-semibold text-badge-emerald-foreground">
          <CheckCircle2 className="mt-0.5 h-5 w-5" />
          <span>
            {result.fileName}: {result.counts.parsed.toLocaleString()} parsed, {result.counts.inserted.toLocaleString()}{' '}
            inserted, {result.counts.skipped.toLocaleString()} skipped.
          </span>
        </div>
      ) : null}
      {error ? (
        <div className="mt-4 flex items-start gap-3 rounded-2xl border border-badge-rose-border bg-badge-rose px-4 py-3 text-sm font-semibold text-badge-rose-foreground">
          <AlertCircle className="mt-0.5 h-5 w-5" />
          <span>{error}</span>
        </div>
      ) : null}
    </section>
  );
}
