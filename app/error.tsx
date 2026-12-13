'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import {
  PageState,
  pageStatePrimaryActionClassName,
  pageStateSecondaryActionClassName,
} from '@/components/feedback/PageState';

export default function RouteError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error('[RouteError]', error);
  }, [error]);

  const digest = error instanceof Error ? (error as Error & { digest?: string }).digest : undefined;

  return (
    <PageState
      icon={AlertTriangle}
      tone="danger"
      role="alert"
      title="Trang này gặp lỗi khi tải"
      description={
        <>
          Dữ liệu dịch không bị ảnh hưởng. Thử tải lại; nếu vẫn lỗi, xem log của container web
          {digest ? (
            <>
              {' '}với mã <code className="font-mono text-foreground">{digest}</code>
            </>
          ) : null}
          .
        </>
      }
    >
      <button type="button" onClick={() => retry()} className={pageStatePrimaryActionClassName}>
        <RotateCcw className="h-4 w-4" aria-hidden="true" />
        Thử lại
      </button>
      <Link href="/" className={pageStateSecondaryActionClassName}>
        Về trang chủ
      </Link>
    </PageState>
  );
}
