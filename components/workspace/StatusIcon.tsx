'use client';

import { AlertCircle, CheckCircle2, Clock3, PencilLine, Sparkles, XCircle } from 'lucide-react';
import type { ComponentType } from 'react';
import type { TranslationStatus } from '@/types';

type WorkspaceLikeStatus = TranslationStatus | 'ai_suggested';

type StatusIconProps = {
  status: WorkspaceLikeStatus;
  className?: string;
};

function getStatusMeta(status: WorkspaceLikeStatus): {
  icon: ComponentType<{ className?: string }>;
  className: string;
  label: string;
} {
  if (status === 'approved') {
    return {
      icon: CheckCircle2,
      className: 'text-emerald-300',
      label: 'Approved',
    };
  }

  if (status === 'human_edited') {
    return {
      icon: PencilLine,
      className: 'text-blue-300',
      label: 'Human Edited',
    };
  }

  if (status === 'ai_translated' || status === 'ai_suggested') {
    return {
      icon: Sparkles,
      className: 'text-indigo-300',
      label: 'AI Suggested',
    };
  }

  if (status === 'rejected') {
    return {
      icon: XCircle,
      className: 'text-rose-300',
      label: 'Rejected',
    };
  }

  if (status === 'needs_review') {
    return {
      icon: AlertCircle,
      className: 'text-amber-300',
      label: 'Needs Review',
    };
  }

  return {
    icon: Clock3,
    className: 'text-zinc-400',
    label: 'Pending',
  };
}

export function StatusIcon(props: StatusIconProps) {
  const { status, className } = props;
  const meta = getStatusMeta(status);
  const Icon = meta.icon;

  return (
    <span
      className={`inline-flex h-7 w-7 items-center justify-center rounded-full border border-zinc-700 bg-zinc-900/70 ${meta.className} ${className ?? ''}`}
      title={meta.label}
      aria-label={meta.label}
    >
      <Icon className="h-4 w-4" />
    </span>
  );
}
