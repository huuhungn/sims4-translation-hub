'use client';

import React, { useState, useEffect } from 'react';
import { Check, Edit3, X, AlertTriangle, Languages, Sparkles, AlertCircle } from 'lucide-react';
import { cn } from '@/lib/utils';

type ReviewItem = {
  id: number;
  instanceId: string;
  englishText: string;
  vietnameseText: string;
  status: string;
  confidenceScore: number;
  evaluationReason: string;
  otherOptions: Array<{ id: number; vietnameseText: string }>;
  contexts: Array<{ contextText: string }>;
};

export default function ReviewPage() {
  const [items, setItems] = useState<ReviewItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editValue, setEditValue] = useState('');

  const fetchItems = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/translations/review?status=ai_generated');
      const json = await res.json();
      if (json.success) setItems(json.data);
    } catch (error) {
      console.error(error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchItems(); }, []);

  const handleAction = async (id: number, status: string, customText?: string) => {
    try {
      await fetch('/api/translations/override', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ translationId: id, status, vietnameseText: customText }),
      });
      setItems(items.filter((item) => item.id !== id));
      setEditingId(null);
    } catch (error) {
      console.error(error);
    }
  };

  if (loading) {
    return (
      <div className="p-10 max-w-6xl mx-auto space-y-6">
        <div className="animate-pulse space-y-8">
          <div className="h-8 bg-zinc-200 rounded w-1/4"></div>
          <div className="h-64 bg-zinc-200/60 rounded-2xl border border-zinc-200"></div>
          <div className="h-64 bg-zinc-200/60 rounded-2xl border border-zinc-200"></div>
        </div>
      </div>
    );
  }

  return (
    <div className="p-10 max-w-6xl mx-auto space-y-10 relative z-10">
      <header className="border-b border-zinc-200/80 pb-6">
        <h1 className="text-3xl font-extrabold tracking-tight text-zinc-900">Human-in-the-Loop</h1>
        <p className="text-zinc-500 mt-2 text-sm max-w-xl font-medium">Audit AI generative fallbacks and low-confidence selections. Your approvals train the pipeline.</p>
      </header>

      {items.length === 0 ? (
        <div className="rounded-3xl border-2 border-dashed border-zinc-200 bg-zinc-50/50 p-16 text-center">
          <div className="mx-auto w-16 h-16 bg-emerald-100 rounded-full flex items-center justify-center mb-6 shadow-inner">
            <Check className="h-8 w-8 text-emerald-600" />
          </div>
          <h3 className="text-2xl font-bold text-zinc-900 tracking-tight">Inbox Zero</h3>
          <p className="text-zinc-500 mt-2 font-medium">No translations currently require manual review. The pipeline is fully clear.</p>
        </div>
      ) : (
        <div className="space-y-8">
          {items.map((item) => (
            <div key={item.id} className="rounded-2xl border border-zinc-200/80 bg-white shadow-sm overflow-hidden hover:shadow-md transition-shadow duration-300">
              
              <div className="bg-zinc-50 border-b border-zinc-100 px-6 py-3.5 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="p-1.5 bg-amber-100 rounded-md">
                    <AlertCircle className="h-4 w-4 text-amber-600" strokeWidth={2.5} />
                  </div>
                  <span className="font-mono text-sm font-semibold tracking-tight text-zinc-600">{item.instanceId}</span>
                </div>
                <div className="flex gap-2">
                  <span className={cn(
                    "inline-flex items-center rounded-lg px-3 py-1 text-xs font-bold uppercase tracking-wider border",
                    item.confidenceScore >= 7 ? "bg-emerald-50 text-emerald-700 border-emerald-200/60" 
                    : item.confidenceScore >= 4 ? "bg-amber-50 text-amber-700 border-amber-200/60"
                    : "bg-rose-50 text-rose-700 border-rose-200/60"
                  )}>
                    AI Confidence: {item.confidenceScore ?? 'N/A'}/10
                  </span>
                </div>
              </div>

              <div className="p-8 grid grid-cols-1 xl:grid-cols-2 gap-10">
                {/* Left Column: Context & Source */}
                <div className="space-y-6">
                  <div className="bg-zinc-50 p-6 rounded-xl border border-zinc-100">
                    <div className="flex items-center gap-2 mb-3 text-zinc-500">
                      <Languages className="w-4 h-4" />
                      <h4 className="text-xs font-bold uppercase tracking-widest">English Source</h4>
                    </div>
                    <p className="text-zinc-900 text-xl font-medium leading-relaxed">{item.englishText}</p>
                  </div>

                  {item.contexts.length > 0 && (
                    <div className="bg-blue-50/50 p-6 rounded-xl border border-blue-100">
                      <div className="flex items-center gap-2 mb-3 text-blue-600">
                        <Sparkles className="w-4 h-4" />
                        <h4 className="text-xs font-bold uppercase tracking-widest">Vector Context</h4>
                      </div>
                      <ul className="space-y-3">
                        {item.contexts.map((ctx, idx) => (
                          <li key={idx} className="text-sm text-blue-900 font-medium bg-white p-3 rounded-lg border border-blue-100 shadow-sm">{ctx.contextText}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                {/* Right Column: AI & Options */}
                <div className="space-y-6">
                  {/* AI Suggestion */}
                  <div>
                    <h4 className="text-xs font-bold text-emerald-600 uppercase tracking-widest mb-3">AI Selected / Generated</h4>
                    {editingId === item.id ? (
                      <textarea
                        className="w-full rounded-xl border-zinc-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 sm:text-base p-4 font-medium"
                        rows={4}
                        value={editValue}
                        onChange={(e) => setEditValue(e.target.value)}
                        autoFocus
                      />
                    ) : (
                      <div className="rounded-xl bg-emerald-50 p-5 border border-emerald-200/60 shadow-sm">
                        <p className="text-emerald-950 font-semibold text-lg">{item.vietnameseText}</p>
                      </div>
                    )}
                    <div className="mt-3 bg-zinc-50 p-4 rounded-xl border border-zinc-100">
                      <span className="text-xs font-bold text-zinc-400 uppercase tracking-widest block mb-1">Reasoning</span>
                      <p className="text-sm text-zinc-600 font-medium">{item.evaluationReason}</p>
                    </div>
                  </div>

                  {/* Rejected Alternatives */}
                  {item.otherOptions.length > 0 && (
                    <div>
                      <h4 className="text-xs font-bold text-zinc-400 uppercase tracking-widest mb-3">Rejected Human Alternatives</h4>
                      <div className="space-y-3">
                        {item.otherOptions.map((opt) => (
                          <div key={opt.id} className="group rounded-xl bg-white p-4 border border-zinc-200 shadow-sm flex justify-between items-center hover:border-blue-300 transition-colors">
                            <span className="font-medium text-zinc-700">{opt.vietnameseText}</span>
                            <button 
                              onClick={() => handleAction(opt.id, 'approved')}
                              className="text-xs bg-zinc-100 hover:bg-blue-600 hover:text-white text-zinc-600 font-bold px-3 py-1.5 rounded-lg transition-colors"
                            >
                              Select This
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Action Footer */}
              <div className="bg-zinc-50 px-8 py-4 border-t border-zinc-100 flex items-center justify-end gap-3">
                {editingId === item.id ? (
                  <>
                    <button onClick={() => setEditingId(null)} className="text-sm font-bold text-zinc-500 hover:text-zinc-900 px-4 py-2.5 rounded-xl transition-colors">Cancel</button>
                    <button onClick={() => handleAction(item.id, 'approved', editValue)} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-blue-700 shadow-sm transition-colors">
                      <Check className="h-4 w-4" strokeWidth={3} /> Save Custom Edit
                    </button>
                  </>
                ) : (
                  <>
                    <button onClick={() => { setEditingId(item.id); setEditValue(item.vietnameseText); }} className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-sm font-bold text-zinc-700 hover:bg-zinc-50 border border-zinc-200 shadow-sm transition-colors">
                      <Edit3 className="h-4 w-4 text-zinc-400" /> Override Target
                    </button>
                    <button onClick={() => handleAction(item.id, 'rejected')} className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-sm font-bold text-rose-600 hover:bg-rose-50 hover:border-rose-200 border border-zinc-200 shadow-sm transition-colors ml-auto">
                      <X className="h-4 w-4" strokeWidth={3} /> Reject
                    </button>
                    <button onClick={() => handleAction(item.id, 'approved')} className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-500 shadow-[0_2px_10px_rgba(16,185,129,0.3)] transition-colors">
                      <Check className="h-4 w-4" strokeWidth={3} /> Approve AI Decision
                    </button>
                  </>
                )}
              </div>

            </div>
          ))}
        </div>
      )}
    </div>
  );
}
