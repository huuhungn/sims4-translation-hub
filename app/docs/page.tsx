import {
  BookOpenText,
  CheckSquare,
  ClipboardList,
  Keyboard,
  Languages,
  ListChecks,
  Search,
} from 'lucide-react';

const workspaceGuides = [
  {
    title: 'Workspace workflow',
    vi: 'Chọn một dòng ở String List, kiểm tra Source Text, sửa Drafting Area, rồi Save Draft hoặc Approve lựa chọn tốt nhất.',
    en: 'Select a row in the String List, inspect Source Text, edit the Drafting Area, then Save Draft or approve the best option.',
  },
  {
    title: 'Source Text chips',
    vi: 'Token Sims, thẻ HTML, URL, ký tự § và xuống dòng \\n được làm nổi bật để tránh sửa nhầm.',
    en: 'Sims tokens, HTML tags, URLs, § literals, and \\n line breaks are highlighted to prevent accidental edits.',
  },
  {
    title: 'Glossary insert',
    vi: 'Bấm glossary chip hoặc nút Insert trong Reference Panel để chèn thuật ngữ tiếng Việt vào vị trí con trỏ.',
    en: 'Click a glossary chip or the Insert button in the Reference Panel to insert the Vietnamese term at the caret.',
  },
  {
    title: 'Find & Replace scope',
    vi: 'Find & Replace chỉ tác động các dòng đã chọn; nếu chưa chọn dòng nào thì chỉ tác động trang đang tải.',
    en: 'Find & Replace affects selected rows; when nothing is selected it only affects the currently loaded page.',
  },
  {
    title: 'Pagination and select all',
    vi: 'Workspace dùng phân trang. Select All chọn trang hiện tại trước, sau đó có lựa chọn mở rộng ra toàn bộ kết quả lọc.',
    en: 'Workspace uses pagination. Select All selects the current page first, then offers an action for all filtered rows.',
  },
  {
    title: 'AI Tasks basics',
    vi: 'AI Tasks hiển thị các job đang chạy, đã hoàn tất hoặc lỗi. Dùng Details để xem debug bundle và retry khi backend cho phép.',
    en: 'AI Tasks shows running, completed, and failed jobs. Use Details for debug bundles and retry when the backend allows it.',
  },
];

const hotkeys = [
  { key: 'Ctrl+H / Ctrl+F', vi: 'Mở Find & Replace', en: 'Open Find & Replace' },
  { key: 'Ctrl+Z', vi: 'Undo trong Drafting Area khi đang gõ; undo replace khi ở ngoài editor', en: 'Undo Drafting Area edits while typing; undo replace outside the editor' },
  { key: 'Ctrl+Y / Ctrl+Shift+Z', vi: 'Redo trong Drafting Area hoặc redo replace tùy vị trí focus', en: 'Redo Drafting Area edits or replace operations depending on focus' },
  { key: 'Tab / Shift+Tab', vi: 'Di chuyển giữa các dòng khi không focus ô nhập liệu', en: 'Move between rows when no input is focused' },
  { key: 'Enter', vi: 'Approve lựa chọn phù hợp khi không focus ô nhập liệu', en: 'Approve the eligible option when no input is focused' },
  { key: 'Ctrl+1–9', vi: 'Đưa lựa chọn thứ N của dòng đang chọn vào Drafting Area (không approve)', en: 'Load the Nth option of the selected row into the Drafting Area (does not approve)' },
  { key: 'Ctrl+Shift+S', vi: 'Chép văn bản nguồn vào Drafting Area', en: 'Copy the source text into the Drafting Area' },
  { key: 'Alt+↑ / Alt+↓', vi: 'Nhảy tới dòng chưa approve trước/sau', en: 'Jump to the previous/next row that is not approved' },
  { key: 'Esc', vi: 'Đóng modal hoặc clear selection', en: 'Close a modal or clear selection' },
];

const futureSections = [
  'Dashboard',
  'Projects',
  'Dictionary',
  'Packs',
  'Memory',
  'Glossary',
  'Upload CSV',
  'Converter',
  'Prompt Settings',
  'Knowledge Base',
];

export default function DocsPage() {
  return (
    <main className="min-h-dvh bg-background px-6 py-8 text-foreground">
      <div className="mx-auto max-w-7xl space-y-6">
        <section className="rounded-2xl border border-border bg-card p-6 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.18em] text-blue-700">
                <BookOpenText className="h-4 w-4" />
                Product Docs
              </div>
              <h1 className="mt-3 text-3xl font-black text-balance">Sims 4 Translation Hub Docs</h1>
              <p className="mt-2 max-w-3xl text-sm leading-6 text-muted-foreground text-pretty">
                Song ngữ English/Vietnamese. This first version focuses on Workspace review, terminology insertion,
                pagination, AI Tasks, and editor hotkeys.
              </p>
            </div>
            <div className="rounded-xl border border-border bg-background px-4 py-3 text-sm font-semibold text-muted-foreground">
              v1 Workspace guide
            </div>
          </div>
        </section>

        <section className="grid gap-4 lg:grid-cols-3">
          {workspaceGuides.map((item) => (
            <article key={item.title} className="rounded-xl border border-border bg-card p-5 shadow-sm">
              <div className="flex items-center gap-2 text-sm font-black text-foreground">
                <CheckSquare className="h-4 w-4 text-blue-700" />
                {item.title}
              </div>
              <p className="mt-3 text-sm leading-6 text-foreground text-pretty">{item.vi}</p>
              <p className="mt-3 border-t border-border pt-3 text-sm leading-6 text-muted-foreground text-pretty">
                {item.en}
              </p>
            </article>
          ))}
        </section>

        <section className="grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
          <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
            <div className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.16em] text-muted-foreground">
              <Keyboard className="h-4 w-4" />
              Hotkeys / Phím tắt
            </div>
            <div className="mt-4 overflow-hidden rounded-xl border border-border">
              {hotkeys.map((item) => (
                <div key={item.key} className="grid gap-3 border-b border-border px-4 py-3 last:border-b-0 md:grid-cols-[160px_1fr_1fr]">
                  <code className="rounded-lg border border-border bg-background px-2 py-1 text-xs font-bold text-foreground">
                    {item.key}
                  </code>
                  <div className="text-sm leading-6 text-foreground">{item.vi}</div>
                  <div className="text-sm leading-6 text-muted-foreground">{item.en}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
            <div className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.16em] text-muted-foreground">
              <ClipboardList className="h-4 w-4" />
              Planned docs
            </div>
            <p className="mt-3 text-sm leading-6 text-muted-foreground text-pretty">
              Các mục dưới đây được giữ chỗ để mở rộng tài liệu theo từng module của sản phẩm.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {futureSections.map((section) => (
                <span key={section} className="rounded-full border border-border bg-background px-3 py-1.5 text-xs font-bold text-muted-foreground">
                  {section}
                </span>
              ))}
            </div>
          </div>
        </section>

        <section className="grid gap-4 md:grid-cols-3">
          <div className="rounded-xl border border-border bg-card p-5">
            <Languages className="h-5 w-5 text-emerald-700" />
            <h2 className="mt-3 text-base font-black">Terminology / Thuật ngữ</h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              Locked glossary terms are highlighted in Source Text and can be inserted directly into drafts.
            </p>
          </div>
          <div className="rounded-xl border border-border bg-card p-5">
            <Search className="h-5 w-5 text-blue-700" />
            <h2 className="mt-3 text-base font-black">Review / Duyệt bản dịch</h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              Use filters, pagination, evaluation scores, and AI Tasks details to review large packs safely.
            </p>
          </div>
          <div className="rounded-xl border border-border bg-card p-5">
            <ListChecks className="h-5 w-5 text-indigo-700" />
            <h2 className="mt-3 text-base font-black">Operations / Vận hành</h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              Queue state, retries, and debug bundles remain in AI Tasks so Workspace can stay focused on translation.
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
