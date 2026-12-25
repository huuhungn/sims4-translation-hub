import { memo } from 'react';
import { formatNumber } from '@/lib/format-number';

type Finding = { translationId: number; reasons: string[]; sourcePreview: string; approvedPreview: string };

const REASON_LABELS: Record<string, string> = {
  empty_approved_text: 'Bản dịch trống',
  low_information_approved_text: 'Bản dịch quá ít nội dung',
  source_copy: 'Chép nguyên bản tiếng Anh',
  english_dominant: 'Phần lớn là tiếng Anh',
  mixed_language: 'Lẫn hai ngôn ngữ',
  protected_syntax_mismatch: 'Lệch thẻ hoặc biến',
  locked_glossary_missing: 'Thiếu thuật ngữ khoá',
  missing_candidate_score: 'Chưa có điểm',
  stale_candidate_score: 'Điểm đã cũ',
};

/** The reasons of an audit of approved rows. A reason lists its rows, a row opens in the workspace. */
export const ApprovedAuditFindings = memo(function ApprovedAuditFindings(props: {
  topReasons: ReadonlyArray<{ reason: string; count: number }>;
  findings: ReadonlyArray<Finding>;
  openReason: string | null;
  onOpenReason: (reason: string | null) => void;
  openRowId: number | null;
  onOpenRow: (translationId: number) => void;
}) {
  const { topReasons, findings, openReason, onOpenReason, openRowId, onOpenRow } = props;
  const open = topReasons.find((item) => item.reason === openReason);
  const rows = open ? findings.filter((finding) => finding.reasons.includes(open.reason)) : [];
  const label = (reason: string) => REASON_LABELS[reason] ?? reason.replaceAll('_', ' ');

  return (
    <div className="mt-2">
      <div className="flex flex-wrap gap-1.5">
        {topReasons.map((item) => (
          <button
            key={item.reason}
            type="button"
            aria-expanded={item.reason === openReason}
            onClick={() => onOpenReason(item.reason === openReason ? null : item.reason)}
            className="rounded-full border border-amber-300 bg-white px-2 py-0.5 font-bold text-amber-950 transition hover:bg-amber-100 aria-expanded:border-amber-600 aria-expanded:bg-amber-100"
          >
            {label(item.reason)}: {formatNumber(item.count)}
          </button>
        ))}
      </div>
      {open ? (
        <>
          {rows.length < open.count ? (
            <p className="mt-2 text-amber-900">
              Đang liệt kê {formatNumber(rows.length)} / {formatNumber(open.count)} dòng: mỗi lần quét chỉ tải {formatNumber(findings.length)} dòng, lấy lần lượt từ từng loại lỗi. Sửa bớt rồi
              quét lại để thấy phần còn lại.
            </p>
          ) : null}
          <ul aria-label={`Dòng có lỗi: ${label(open.reason)}`} className="mt-2 max-h-48 space-y-1 overflow-y-auto pr-1">
            {rows.map((row) => (
              <li key={row.translationId}>
                <button
                  type="button"
                  aria-current={row.translationId === openRowId || undefined}
                  onClick={() => onOpenRow(row.translationId)}
                  className="w-full rounded-md border border-amber-200 bg-white px-2 py-1 text-left transition hover:bg-amber-100 aria-[current]:border-amber-600 aria-[current]:bg-amber-100"
                >
                  <span className="block truncate text-muted-foreground">{row.sourcePreview}</span>
                  <span className="block truncate font-bold text-foreground">{row.approvedPreview || '(trống)'}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
});
