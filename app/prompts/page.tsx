'use client';

import React, { useState, useEffect } from 'react';
import { Save, AlertCircle, Cpu, FileJson, Server } from 'lucide-react';
import { cn } from '@/lib/utils';

type PromptTemplate = {
  id: string;
  modelName: string;
  evaluationPrompt: string;
  fallbackPrompt: string;
  updatedAt: string;
};

export default function PromptsPage() {
  const [prompts, setPrompts] = useState<PromptTemplate[]>([]);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [selectedModel, setSelectedModel] = useState<string>('');
  const [evalPrompt, setEvalPrompt] = useState('');
  const [fallbackPrompt, setFallbackPrompt] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error', text: string } | null>(null);

  useEffect(() => {
    // Fetch stored prompt templates
    fetch('/api/prompts')
      .then(res => res.json())
      .then(data => {
        if (data.success && data.data.length > 0) {
          setPrompts(data.data);
          selectModel(data.data[0]);
        }
      });
      
    // Fetch available Ollama models
    fetch('/api/ollama/models')
      .then(res => res.json())
      .then(data => {
        if (data.success) {
          setAvailableModels(data.models);
        }
      });
  }, []);

  const selectModel = (p: PromptTemplate) => {
    setSelectedModel(p.modelName);
    setEvalPrompt(p.evaluationPrompt);
    setFallbackPrompt(p.fallbackPrompt);
    setMessage(null);
  };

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
    } catch (error) {
      setMessage({ type: 'error', text: 'Network error.' });
    } finally {
      setSaving(false);
      setTimeout(() => setMessage(null), 5000);
    }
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
          <p className="font-bold mb-1">LangChain Variables Required</p>
          <p className="text-blue-800/80">Ensure you retain variables like <code className="bg-white/60 px-1.5 py-0.5 rounded border border-blue-200">{"{englishText}"}</code>, <code className="bg-white/60 px-1.5 py-0.5 rounded border border-blue-200">{"{optionsString}"}</code>, and <code className="bg-white/60 px-1.5 py-0.5 rounded border border-blue-200">{"{format_instructions}"}</code> so the parser can inject data.</p>
        </div>
      </div>

      <div className="bg-white p-8 rounded-3xl border border-zinc-200/80 shadow-sm space-y-8">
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
                   setEvalPrompt('You are an expert evaluating translations...');
                   setFallbackPrompt('Translate the following carefully...');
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
            <label className="flex items-center gap-2 text-sm font-bold text-indigo-600 mb-3 uppercase tracking-widest">
              <FileJson className="w-4 h-4" /> Evaluation Prompt
            </label>
            <textarea
              rows={16}
              value={evalPrompt}
              onChange={(e) => setEvalPrompt(e.target.value)}
              className="w-full rounded-2xl border-zinc-200 shadow-inner focus:border-indigo-500 focus:ring-indigo-500 p-5 font-mono text-[13px] leading-relaxed bg-zinc-950 text-emerald-400 font-medium resize-none"
              spellCheck={false}
            />
          </div>

          <div>
            <label className="flex items-center gap-2 text-sm font-bold text-emerald-600 mb-3 uppercase tracking-widest">
              <FileJson className="w-4 h-4" /> Generative Fallback Prompt
            </label>
            <textarea
              rows={16}
              value={fallbackPrompt}
              onChange={(e) => setFallbackPrompt(e.target.value)}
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
