import {
  ArrowRightLeft,
  BookOpenText,
  BotMessageSquare,
  BrainCircuit,
  CheckSquare,
  Database,
  FolderKanban,
  FolderSearch,
  History,
  Languages,
  LayoutDashboard,
  ListChecks,
  PackageOpen,
  ServerCog,
  UploadCloud,
} from 'lucide-react';

/** The pages of the hub, in sidebar order. The command palette lists the same ones. */
export const navItems = [
  { name: 'Tổng quan', href: '/dashboard', icon: LayoutDashboard },
  { name: 'Không gian dịch', href: '/workspace', icon: CheckSquare },
  { name: 'Thay đổi', href: '/changes', icon: History },
  { name: 'Tác vụ AI', href: '/ai-tasks', icon: ListChecks },
  { name: 'Dự án', href: '/projects', icon: FolderKanban },
  { name: 'Từ điển', href: '/dictionary', icon: Database },
  { name: 'Pack', href: '/packs', icon: PackageOpen },
  { name: 'Bộ nhớ', href: '/memory', icon: BrainCircuit },
  { name: 'Bảng thuật ngữ', href: '/glossary', icon: Languages },
  { name: 'Tải lên CSV', href: '/upload', icon: UploadCloud },
  { name: 'Chuyển đổi', href: '/converter', icon: ArrowRightLeft },
  { name: 'Kiểm tra Mods', href: '/mods-check', icon: FolderSearch },
  { name: 'Cài đặt prompt', href: '/prompts', icon: BotMessageSquare },
  { name: 'Kho tri thức', href: '/knowledge-base', icon: ServerCog },
  { name: 'Tài liệu', href: '/docs', icon: BookOpenText },
];

/** The browser tab names the open page, so several hub tabs can be told apart. */
export function pageTitle(pathname: string | null): string {
  const item = navItems.find(({ href }) => pathname === href || pathname?.startsWith(`${href}/`));
  return item ? `${item.name} · Sims 4 Hub` : 'Sims 4 Hub';
}
