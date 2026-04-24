'use client';

import React from 'react';
import { AlertTriangle } from 'lucide-react';

type AppErrorBoundaryProps = {
  title: string;
  description: string;
  children: React.ReactNode;
};

type AppErrorBoundaryState = {
  hasError: boolean;
};

export class AppErrorBoundary extends React.Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  constructor(props: AppErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): AppErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: unknown) {
    console.error('[AppErrorBoundary]', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="rounded-2xl border border-rose-500/25 bg-rose-500/10 p-8 text-center shadow-2xl shadow-black/20">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-3xl border border-rose-500/30 bg-zinc-950/60">
            <AlertTriangle className="h-8 w-8 text-rose-200" />
          </div>
          <h2 className="mt-4 text-xl font-black tracking-tight text-zinc-100">{this.props.title}</h2>
          <p className="mt-2 text-sm leading-relaxed text-rose-100/90">{this.props.description}</p>
        </div>
      );
    }

    return this.props.children;
  }
}
