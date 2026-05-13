import type { ReactNode } from 'react';
import { adminTokens } from '@/lib/design-tokens';
import { cn } from '@/lib/utils';

export function AdminPageShell({
  children,
  className
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn(adminTokens.page, className)}>
      <div className={adminTokens.container}>{children}</div>
    </div>
  );
}
