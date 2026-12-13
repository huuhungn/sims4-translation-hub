import Link from 'next/link';
import { SearchX } from 'lucide-react';
import {
  PageState,
  pageStatePrimaryActionClassName,
  pageStateSecondaryActionClassName,
} from '@/components/feedback/PageState';

export default function NotFound() {
  return (
    <PageState
      icon={SearchX}
      title="Không có trang này"
      description="Đường dẫn có thể đã đổi hoặc gõ sai. Mở Workspace để tiếp tục soát bản dịch."
    >
      <Link href="/workspace" className={pageStatePrimaryActionClassName}>
        Mở Workspace
      </Link>
      <Link href="/" className={pageStateSecondaryActionClassName}>
        Về trang chủ
      </Link>
    </PageState>
  );
}
