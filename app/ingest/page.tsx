'use client';

import React, { useState } from 'react';
import { UploadCloud, CheckCircle2, AlertCircle, FileJson } from 'lucide-react';
import { cn } from '@/lib/utils';

export default function IngestPage() {
  const [jsonInput, setJsonInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error', text: string } | null>(null);

  const handleIngest = async () => {
    if (!jsonInput.trim()) {
      setMessage({ type: 'error', text: 'Please provide a JSON payload.' });
      return;
    }

    let parsedPayload;
    try {
      parsedPayload = JSON.parse(jsonInput);
    } catch (e) {
      setMessage({ type: 'error', text: 'Invalid JSON format.' });
      return;
    }

    setLoading(true);
    setMessage(null);

    try {
      const res = await fetch('/api/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsedPayload),
      });
      const data = await res.json();
      
      if (res.ok && data.success) {
        setMessage({ type: 'success', text: data.message });
        setJsonInput('');
      } else {
        setMessage({ type: 'error', text: data.error || 'Failed to ingest data.' });
      }
    } catch (error) {
      setMessage({ type: 'error', text: 'Network error occurred during ingestion.' });
    } finally {
      setLoading(false);
    }
  };

  const loadExample = () => {
    setJsonInput(JSON.stringify([
      {
        instanceId: "0x1A2B3C4D",
        englishText: "Are you sure you want to delete this?",
        options: [
          "Bạn có chắc chắn muốn xoá điều này không?",
          "Chắc chắn xoá cái này?",
          "Xác nhận xoá?"
        ]
      }
    ], null, 2));
  };

  return (
    <div className="p-10 max-w-5xl mx-auto space-y-8 relative z-10">
      <header className="border-b border-zinc-200/80 pb-6">
        <h1 className="text-3xl font-extrabold tracking-tight text-zinc-900">Data Ingestion</h1>
        <p className="text-zinc-500 mt-2 text-sm max-w-xl font-medium">Native standalone pipeline for translating Sims 4 language files. Embeddings will be automatically generated upon ingestion.</p>
      </header>

      <div className="bg-white p-8 rounded-3xl border border-zinc-200/80 shadow-sm space-y-8">
        <div>
          <div className="flex items-center justify-between mb-3">
             <label className="flex items-center gap-2 text-sm font-bold text-zinc-900 uppercase tracking-widest">
               <FileJson className="w-4 h-4 text-zinc-400" /> JSON Payload
             </label>
             <button onClick={loadExample} className="text-xs font-bold text-blue-600 hover:text-blue-800 transition-colors">Load Example Payload</button>
          </div>
          
          <textarea
            rows={15}
            value={jsonInput}
            onChange={(e) => setJsonInput(e.target.value)}
            placeholder={'[\n  {\n    "instanceId": "...",\n    "englishText": "...",\n    "options": ["..."]\n  }\n]'}
            className="w-full rounded-2xl border-zinc-200 shadow-inner focus:border-blue-500 focus:ring-blue-500 p-5 font-mono text-sm leading-relaxed bg-zinc-50 text-zinc-800 font-medium resize-none"
            spellCheck={false}
          />
        </div>

        <div className="flex items-center justify-between pt-6 border-t border-zinc-100">
          <div className="h-10">
            {message && (
              <div className={cn("flex items-center gap-2 px-4 py-2.5 rounded-xl border text-sm font-bold shadow-sm", 
                message.type === 'success' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-rose-50 text-rose-700 border-rose-200'
              )}>
                {message.type === 'success' ? <CheckCircle2 className="w-5 h-5" /> : <AlertCircle className="w-5 h-5" />}
                {message.text}
              </div>
            )}
          </div>
          <button
            onClick={handleIngest}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl bg-zinc-900 px-8 py-3.5 text-sm font-bold text-white hover:bg-black shadow-md disabled:opacity-50 disabled:cursor-not-allowed transition-all duration-200 hover:-translate-y-0.5"
          >
            <UploadCloud className="h-5 w-5" />
            {loading ? 'Processing & Embedding...' : 'Start Processing'}
          </button>
        </div>
      </div>
    </div>
  );
}
