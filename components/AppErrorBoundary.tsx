'use client';

import React from 'react';
import { AlertTriangle } from 'lucide-react';

type AppErrorBoundaryProps = {
  title: string;
  description: string;
  resetKey?: string | number | null;
  retryLabel?: string;
  onRetry?: () => void;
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

  componentDidUpdate(previousProps: AppErrorBoundaryProps) {
    if (this.state.hasError && previousProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="rounded-2xl border border-rose-500/25 bg-rose-500/10 p-8 text-center shadow-2xl shadow-foreground/5">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-3xl border border-rose-500/30 bg-background/60">
            <AlertTriangle className="h-8 w-8 text-rose-700" />
          </div>
          <h2 className="mt-4 text-xl font-black tracking-tight text-foreground">{this.props.title}</h2>
          <p className="mt-2 text-sm leading-relaxed text-rose-700/90">{this.props.description}</p>
          <button
            type="button"
            onClick={() => {
              this.setState({ hasError: false });
              this.props.onRetry?.();
            }}
            className="mt-5 inline-flex items-center justify-center rounded-xl border border-rose-300/35 bg-rose-400/15 px-4 py-2 text-sm font-bold text-rose-50 transition hover:bg-rose-400/25"
          >
            {this.props.retryLabel ?? 'Retry'}
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
