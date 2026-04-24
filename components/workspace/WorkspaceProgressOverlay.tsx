import { Loader2 } from 'lucide-react';

export function WorkspaceProgressOverlay(props: {
  title: string;
  description: string;
}) {
  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-10 shadow-2xl shadow-black/20">
      <div className="mx-auto flex max-w-2xl flex-col items-center justify-center gap-5 text-center">
        <div className="flex h-20 w-20 items-center justify-center rounded-3xl border border-blue-500/20 bg-blue-500/10 shadow-inner shadow-black/30">
          <Loader2 className="h-10 w-10 animate-spin text-blue-300" />
        </div>
        <div className="space-y-2">
          <h2 className="text-2xl font-black tracking-tight text-zinc-100">{props.title}</h2>
          <p className="max-w-xl text-sm leading-relaxed text-zinc-400">{props.description}</p>
        </div>
      </div>
    </div>
  );
}
