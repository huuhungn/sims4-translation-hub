import type { ReactNode } from 'react';
import { adminTokens } from '@/lib/design-tokens';

export function AdminPageShell({ children }: { children: ReactNode }) {
  return (
    <div className={adminTokens.page}>
      <div className={adminTokens.container}>{children}</div>
    </div>
  );
}
