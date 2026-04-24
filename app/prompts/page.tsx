'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Save, AlertCircle, Cpu, FileJson, Info, Server } from 'lucide-react';
import { cn } from '@/lib/utils';
import { DEFAULT_EVALUATION_PROMPT, DEFAULT_FALLBACK_PROMPT } from '@/lib/prompt-defaults';

type PromptTemplate = {
  id: string;
  modelName: string;
  evaluationPrompt: string;
  fallbackPrompt: string;
  updatedAt: string;
};

export default function PromptsPage() {
  const [activeField, setActiveField] = useState<'evaluation' | 'fallback'>('fallback');
  const [prompts, setPrompts] = useState<PromptTemplate[]>([]);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [selectedModel, setSelectedModel] = useState<string>('');
  const [evalPrompt, setEvalPrompt] = useState('');
  const [fallbackPrompt, setFallbackPrompt] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error', text: string } | null>(null);
  const evaluationRef = useRef<HTMLTextAreaElement | null>(null);
  const fallbackRef = useRef<HTMLTextAreaElement | null>(null);
  const promptVariables = ['{context}', '{englishText}', '{contextText}', '{glossaryText}', '{pronounContext}', '{format_instructions}'];

  const selectModel = (p: PromptTemplate) => {
    setSelectedModel(p.modelName);
    setEvalPrompt(p.evaluationPrompt);
    setFallbackPrompt(p.fallbackPrompt);
    setMessage(null);
  };

  useEffect(() => {
    Promise.all([
      fetch('/api/prompts').then((res) => res.json()),
      fetch('/api/ollama/models').then((res) => res.json()),
    ])
      .then(([promptData, modelData]) => {
        const loadedPrompts = promptData.success ? promptData.data : [];
        const loadedModels = modelData.success ? modelData.models : [];

        setPrompts(loadedPrompts);
        setAvailableModels(loadedModels);

        if (loadedPrompts.length > 0) {
          selectModel(loadedPrompts[0]);
          return;
        }

        const initialModel = loadedModels[0] || 'gemma4:latest';
        setSelectedModel(initialModel);
        setEvalPrompt(DEFAULT_EVALUATION_PROMPT);
        setFallbackPrompt(DEFAULT_FALLBACK_PROMPT);
      })
      .catch(() => {
        setSelectedModel('gemma4:latest');
        setEvalPrompt(DEFAULT_EVALUATION_PROMPT);
        setFallbackPrompt(DEFAULT_FALLBACK_PROMPT);
      });
  }, []);

  const handleSave = async () => {
    if (!selectedModel) {
      setMessage({ type: 'error', text: 'Model name is required.' });
      return;
    }
    
    setSaving(true);
    try {
      const res = await fetch('/api/prompts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modelName: selectedModel,
          evaluationPrompt: evalPrompt,
          fallbackPrompt: fallbackPrompt,
        })
      });
      const data = await res.json();
      if (data.success) {
        setMessage({ type: 'success', text: 'Prompts saved securely. Pipeline will reflect changes immediately.' });
        // Refresh prompts list if new model added
        if (!prompts.find(p => p.modelName === selectedModel)) {
           fetch('/api/prompts').then(r=>r.json()).then(d=> { if(d.success) setPrompts(d.data); });
        }
      } else {
        setMessage({ type: 'error', text: data.error || 'Failed to save.' });
      }
    } catch {
      setMessage({ type: 'error', text: 'Network error.' });
    } finally {
      setSaving(false);
      setTimeout(() => setMessage(null), 5000);
    }
  };

  const tooltipClassName =
    'absolute left-0 top-full z-20 mt-2 hidden w-80 rounded-2xl border border-zinc-200 bg-white/95 p-4 text-xs font-medium normal-case tracking-normal text-zinc-600 shadow-xl backdrop-blur group-hover:block group-focus-within:block';

  const insertVariable = (variable: string) => {
    const targetField = activeField === 'evaluation' ? evaluationRef.current : fallbackRef.current;
    const currentValue = activeField === 'evaluation' ? evalPrompt : fallbackPrompt;
    const setter = activeField === 'evaluation' ? setEvalPrompt : setFallbackPrompt;

    if (!targetField) {
      setter((current) => `${current}${current.length > 0 ? '\n' : ''}${variable}`);
      return;
    }

    const start = targetField.selectionStart ?? currentValue.length;
    const end = targetField.selectionEnd ?? currentValue.length;
    const nextValue = `${currentValue.slice(0, start)}${variable}${currentValue.slice(end)}`;
    setter(nextValue);

    window.requestAnimationFrame(() => {
      const nextCaret = start + variable.length;
      targetField.focus();
      targetField.setSelectionRange(nextCaret, nextCaret);
    });
  };

  return (
    <div className="p-10 max-w-5xl mx-auto space-y-8 relative z-10">
      <header className="border-b border-zinc-200/80 pb-6 flex justify-between items-end">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-zinc-900">Prompt Engineering</h1>
          <p className="text-zinc-500 mt-2 text-sm max-w-xl font-medium">Fine-tune evaluation logic and fallback constraints dynamically without redeploying the worker.</p>
        </div>
        <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 bg-blue-50/50 rounded-lg border border-blue-200 shadow-sm text-sm font-semibold text-blue-700">
          <Server className="w-4 h-4" />
          Provider: Ollama
        </div>
      </header>

      <div className="flex items-start gap-4 p-5 bg-blue-50/80 border border-blue-200/60 rounded-2xl text-blue-900 text-sm shadow-sm">
        <AlertCircle className="h-5 w-5 text-blue-600 flex-shrink-0 mt-0.5" />
        <div className="font-medium">
          <p className="font-bold mb-1">Prompt Variables</p>
          <p className="text-blue-800/80">Fallback generation supports <code className="bg-white/60 px-1.5 py-0.5 rounded border border-blue-200">{"{context}"}</code> as the short alias, plus legacy placeholders like <code className="bg-white/60 px-1.5 py-0.5 rounded border border-blue-200">{"{englishText}"}</code>, <code className="bg-white/60 px-1.5 py-0.5 rounded border border-blue-200">{"{contextText}"}</code>, <code className="bg-white/60 px-1.5 py-0.5 rounded border border-blue-200">{"{glossaryText}"}</code>, and <code className="bg-white/60 px-1.5 py-0.5 rounded border border-blue-200">{"{pronounContext}"}</code>. Evaluation prompts remain guidance-only and keep using the existing 1-10 scoring pipeline.</p>
        </div>
      </div>

      <div className="bg-white p-8 rounded-3xl border border-zinc-200/80 shadow-sm space-y-8">
        <div className="rounded-2xl border border-zinc-200/80 bg-zinc-50/80 p-5">
          <div className="text-xs font-bold uppercase tracking-[0.18em] text-zinc-500">Interactive Prompt Variables</div>
          <div className="mt-3 flex flex-wrap gap-2">
            {promptVariables.map((variable) => (
              <button
                key={variable}
                type="button"
                onClick={() => insertVariable(variable)}
                className="inline-flex items-center rounded-full border border-blue-200 bg-white px-3 py-1.5 text-xs font-bold tracking-wide text-blue-700 transition-all duration-200 hover:-translate-y-0.5 hover:border-blue-300 hover:bg-blue-50"
              >
                {variable}
              </button>
            ))}
          </div>
          <p className="mt-3 text-xs text-zinc-500">
            Variables are inserted into the currently focused textarea, or appended to the active prompt if no caret is available.
          </p>
        </div>

        <div>
          <label className="flex items-center gap-2 text-sm font-bold text-zinc-900 mb-3 uppercase tracking-widest">
            <Cpu className="w-4 h-4 text-zinc-400" /> Target Model
          </label>
          <div className="flex flex-col sm:flex-row gap-4">
            <select
              value={selectedModel}
              onChange={(e) => {
                 setSelectedModel(e.target.value);
                 const existing = prompts.find(p => p.modelName === e.target.value);
                 if (existing) {
                   setEvalPrompt(existing.evaluationPrompt);
                   setFallbackPrompt(existing.fallbackPrompt);
                 } else {
                   setEvalPrompt(DEFAULT_EVALUATION_PROMPT);
                   setFallbackPrompt(DEFAULT_FALLBACK_PROMPT);
                 }
              }}
              className="flex-1 rounded-xl border-zinc-200 shadow-sm focus:border-blue-500 focus:ring-blue-500 text-base p-3.5 font-mono bg-zinc-50 font-semibold text-zinc-800 cursor-pointer appearance-none"
              style={{ backgroundImage: `url("data:image/svg+xml,%3csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 20 20'%3e%3cpath stroke='%236b7280' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.5' d='M6 8l4 4 4-4'/%3e%3c/svg%3e")`, backgroundPosition: 'right 0.5rem center', backgroundRepeat: 'no-repeat', backgroundSize: '1.5em 1.5em', paddingRight: '2.5rem' }}
            >
              <option value="" disabled>Select an Ollama model...</option>
              {availableModels.length > 0 ? (
                availableModels.map(model => (
                  <option key={model} value={model}>{model}</option>
                ))
              ) : (
                <option value={selectedModel || 'gemma4:latest'}>{selectedModel || 'gemma4:latest'}</option>
              )}
            </select>
            
            <div className="flex gap-2 flex-wrap items-center">
              <span className="text-xs font-bold text-zinc-400 uppercase tracking-widest mr-2">Configured:</span>
              {prompts.map(p => (
                <button 
                  key={p.id} 
                  onClick={() => selectModel(p)}
                  className={cn("px-4 py-3 border rounded-xl text-xs font-bold transition-colors shadow-sm", 
                    selectedModel === p.modelName ? "bg-zinc-900 text-white border-zinc-900" : "bg-white text-zinc-600 hover:bg-zinc-50 border-zinc-200"
                  )}
                >
                  {p.modelName}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-8">
          <div>
            <div className="mb-3 flex items-center gap-2">
              <label className="flex items-center gap-2 text-sm font-bold text-indigo-600 uppercase tracking-widest">
                <FileJson className="w-4 h-4" /> Evaluation Prompt
              </label>
              <div className="group relative">
                <button
                  type="button"
                  aria-label="Evaluation prompt info"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-indigo-200 bg-indigo-50 text-indigo-600 shadow-sm"
                >
                  <Info className="h-3.5 w-3.5" />
                </button>
                <div className={tooltipClassName}>
                  <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-indigo-500">Evaluation</div>
                  <div className="mt-2 leading-relaxed">
                    Used to score and choose the best translation from multiple existing candidates.
                  </div>
                </div>
              </div>
            </div>
            <textarea
              ref={evaluationRef}
              rows={16}
              value={evalPrompt}
              onChange={(e) => setEvalPrompt(e.target.value)}
              onFocus={() => setActiveField('evaluation')}
              className="w-full rounded-2xl border-zinc-200 shadow-inner focus:border-indigo-500 focus:ring-indigo-500 p-5 font-mono text-[13px] leading-relaxed bg-zinc-950 text-emerald-400 font-medium resize-none"
              spellCheck={false}
            />
          </div>

          <div>
            <div className="mb-3 flex items-center gap-2">
              <label className="flex items-center gap-2 text-sm font-bold text-emerald-600 uppercase tracking-widest">
                <FileJson className="w-4 h-4" /> Generative Fallback Prompt
              </label>
              <div className="group relative">
                <button
                  type="button"
                  aria-label="Generative fallback prompt info"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-emerald-200 bg-emerald-50 text-emerald-600 shadow-sm"
                >
                  <Info className="h-3.5 w-3.5" />
                </button>
                <div className={tooltipClassName}>
                  <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-emerald-500">Generative</div>
                  <div className="mt-2 leading-relaxed">
                    Used to create a brand-new translation when no suitable candidate exists.
                  </div>
                </div>
              </div>
            </div>
            <textarea
              ref={fallbackRef}
              rows={16}
              value={fallbackPrompt}
              onChange={(e) => setFallbackPrompt(e.target.value)}
              onFocus={() => setActiveField('fallback')}
              className="w-full rounded-2xl border-zinc-200 shadow-inner focus:border-emerald-500 focus:ring-emerald-500 p-5 font-mono text-[13px] leading-relaxed bg-zinc-950 text-blue-400 font-medium resize-none"
              spellCheck={false}
            />
          </div>
        </div>

        <div className="flex items-center justify-between pt-6 border-t border-zinc-100">
          <div className="h-6">
            {message && (
              <span className={cn("text-sm font-bold px-4 py-2 rounded-lg", 
                message.type === 'success' ? 'bg-emerald-50 text-emerald-600 border border-emerald-100' : 'bg-rose-50 text-rose-600 border border-rose-100'
              )}>
                {message.text}
              </span>
            )}
          </div>
          <button
            onClick={handleSave}
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-8 py-3.5 text-sm font-bold text-white hover:bg-blue-700 shadow-[0_2px_15px_rgba(37,99,235,0.4)] disabled:opacity-50 transition-all duration-200 hover:-translate-y-0.5"
          >
            <Save className="h-4 w-4" /> {saving ? 'Committing...' : 'Deploy Configuration'}
          </button>
        </div>
      </div>
    </div>
  );
}
