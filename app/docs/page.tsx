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
    title: 'Quy trình trong Không gian dịch',
    vi: 'Chọn một dòng trong danh sách chuỗi, kiểm tra bản tiếng Anh, sửa trong khung soạn thảo, rồi lưu nháp hoặc duyệt phương án tốt nhất.',
    en: 'Select a row in the String List, inspect Source Text, edit the Drafting Area, then Save Draft or approve the best option.',
  },
  {
    title: 'Nhãn trong bản tiếng Anh',
    vi: 'Token Sims, thẻ HTML, URL, ký tự § và xuống dòng \\n được làm nổi bật để tránh sửa nhầm.',
    en: 'Sims tokens, HTML tags, URLs, § literals, and \\n line breaks are highlighted to prevent accidental edits.',
  },
  {
    title: 'Chèn thuật ngữ',
    vi: 'Bấm nhãn thuật ngữ hoặc nút Chèn trong bảng tham khảo để chèn thuật ngữ tiếng Việt vào vị trí con trỏ.',
    en: 'Click a glossary chip or the Insert button in the Reference Panel to insert the Vietnamese term at the caret.',
  },
  {
    title: 'Phạm vi Tìm và thay thế',
    vi: 'Tìm và thay thế chỉ tác động các dòng đã chọn; nếu chưa chọn dòng nào thì chỉ tác động trang đang tải.',
    en: 'Find & Replace affects selected rows; when nothing is selected it only affects the currently loaded page.',
  },
  {
    title: 'Phân trang và chọn tất cả',
    vi: 'Không gian dịch dùng phân trang. Chọn tất cả sẽ chọn trang hiện tại trước, sau đó cho phép mở rộng ra toàn bộ kết quả lọc.',
    en: 'Workspace uses pagination. Select All selects the current page first, then offers an action for all filtered rows.',
  },
  {
    title: 'Cơ bản về Tác vụ AI',
    vi: 'Tác vụ AI hiển thị các tác vụ đang chạy, đã hoàn tất hoặc thất bại. Dùng Chi tiết để xem gói gỡ lỗi và thử lại khi backend cho phép.',
    en: 'AI Tasks shows running, completed, and failed jobs. Use Details for debug bundles and retry when the backend allows it.',
  },
];

const hotkeys = [
  { key: 'Ctrl+H / Ctrl+F', vi: 'Mở Tìm và thay thế', en: 'Open Find & Replace' },
  { key: 'Ctrl+Z', vi: 'Hoàn tác trong khung soạn thảo khi đang gõ; hoàn tác thay thế khi ở ngoài khung soạn thảo', en: 'Undo Drafting Area edits while typing; undo replace outside the editor' },
  { key: 'Ctrl+Y / Ctrl+Shift+Z', vi: 'Làm lại trong khung soạn thảo hoặc làm lại thay thế, tùy vị trí con trỏ', en: 'Redo Drafting Area edits or replace operations depending on focus' },
  { key: '↓ / ↑', vi: 'Sang dòng kế tiếp hoặc dòng trước khi không ở trong ô nhập liệu', en: 'Open the next or previous row when no input is focused' },
  { key: 'Tab / Shift+Tab', vi: 'Cũng chuyển dòng khi đang chọn một dòng trong danh sách; ở nơi khác thì đi qua các nút như bình thường', en: 'Also moves between rows while a list row has the focus; elsewhere it moves through the controls as usual' },
  { key: 'Enter', vi: 'Duyệt phương án phù hợp khi không ở trong ô nhập liệu', en: 'Approve the eligible option when no input is focused' },
  { key: 'Ctrl+1–9', vi: 'Đưa phương án thứ N của dòng đang chọn vào khung soạn thảo (không duyệt)', en: 'Load the Nth option of the selected row into the Drafting Area (does not approve)' },
  { key: 'Ctrl+Shift+S', vi: 'Chép bản tiếng Anh vào khung soạn thảo', en: 'Copy the source text into the Drafting Area' },
  { key: 'Alt+↑ / Alt+↓', vi: 'Nhảy tới dòng chưa duyệt liền trước/liền sau', en: 'Jump to the previous/next row that is not approved' },
  { key: 'Esc', vi: 'Đóng hộp thoại hoặc bỏ chọn', en: 'Close a modal or clear selection' },
];

const futureSections = [
  'Tổng quan',
  'Dự án',
  'Từ điển',
  'Pack',
  'Bộ nhớ',
  'Bảng thuật ngữ',
  'Tải lên CSV',
  'Chuyển đổi',
  'Cài đặt prompt',
  'Kho tri thức',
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
                Tài liệu sản phẩm
              </div>
              <h1 className="mt-3 text-3xl font-black text-balance">Tài liệu Sims 4 Translation Hub</h1>
              <p className="mt-2 max-w-3xl text-sm leading-6 text-muted-foreground text-pretty">
                Song ngữ Việt/Anh. Phiên bản đầu tiên tập trung vào việc soát trong Không gian dịch, chèn thuật ngữ,
                phân trang, Tác vụ AI và phím tắt của trình soạn thảo.
              </p>
            </div>
            <div className="rounded-xl border border-border bg-background px-4 py-3 text-sm font-semibold text-muted-foreground">
              Hướng dẫn Không gian dịch v1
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
              Phím tắt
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
              Tài liệu dự kiến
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
            <h2 className="mt-3 text-base font-black">Thuật ngữ</h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              Thuật ngữ khóa được làm nổi bật trong bản tiếng Anh và có thể chèn thẳng vào bản nháp.
            </p>
          </div>
          <div className="rounded-xl border border-border bg-card p-5">
            <Search className="h-5 w-5 text-blue-700" />
            <h2 className="mt-3 text-base font-black">Soát bản dịch</h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              Dùng bộ lọc, phân trang, điểm chấm và chi tiết trong Tác vụ AI để soát an toàn các pack lớn.
            </p>
          </div>
          <div className="rounded-xl border border-border bg-card p-5">
            <ListChecks className="h-5 w-5 text-indigo-700" />
            <h2 className="mt-3 text-base font-black">Vận hành</h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              Trạng thái hàng đợi, lần thử lại và gói gỡ lỗi nằm trong Tác vụ AI để Không gian dịch chỉ tập trung vào việc dịch.
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
