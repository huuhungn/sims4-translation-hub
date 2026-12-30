import type { GlossarySeedPreview } from '@/app/prompts/_lib/types';

export function GlossarySeedReport({ glossarySeedPreview }: { glossarySeedPreview: GlossarySeedPreview }) {
  return (
    <div className="mt-4 rounded-xl border border-purple-200 bg-purple-50 px-4 py-3 text-xs font-semibold leading-5 text-purple-900">
      <div className="font-black uppercase tracking-[0.14em]">Báo cáo khởi tạo bảng thuật ngữ</div>
      <div className="mt-2">
        {(glossarySeedPreview.toInsert?.length ?? 0).toLocaleString('vi-VN')} mục sẽ thêm, {(glossarySeedPreview.toUpdate?.length ?? 0).toLocaleString('vi-VN')} dòng hệ thống sẽ cập nhật, {(glossarySeedPreview.alreadyPresent?.length ?? 0).toLocaleString('vi-VN')} mục đã có, {(glossarySeedPreview.preservedManual?.length ?? 0).toLocaleString('vi-VN')} dòng thủ công được giữ, {(glossarySeedPreview.skippedAmbiguous?.length ?? 0).toLocaleString('vi-VN')} mục bỏ qua vì mơ hồ.
      </div>
      {glossarySeedPreview.toInsert?.length ? (
        <div className="mt-2">
          <span className="font-black">Thuật ngữ sắp thêm:</span>{' '}
          {glossarySeedPreview.toInsert.slice(0, 5).map((entry) => `${entry.englishTerm} -> ${entry.vietnameseTerm}${entry.isLocked === false ? ' (tham khảo)' : ' (khóa)'}`).join('; ')}
        </div>
      ) : null}
      {glossarySeedPreview.toUpdate?.length ? (
        <div className="mt-2">
          <span className="font-black">Cập nhật hệ thống:</span>{' '}
          {glossarySeedPreview.toUpdate.slice(0, 5).map((entry) => `${entry.englishTerm}: ${entry.previousVietnameseTerm} -> ${entry.vietnameseTerm}`).join('; ')}
        </div>
      ) : null}
      {glossarySeedPreview.preservedManual?.length ? (
        <div className="mt-2">
          <span className="font-black">Giữ bản thủ công:</span>{' '}
          {glossarySeedPreview.preservedManual.slice(0, 5).map((entry) => `${entry.englishTerm}: giữ ${entry.currentVietnameseTerm}`).join('; ')}
        </div>
      ) : null}
      {glossarySeedPreview.affectedRows?.length ? (
        <div className="mt-2">
          <span className="font-black">Sẽ ảnh hưởng:</span>{' '}
          {glossarySeedPreview.affectedRows.slice(0, 5).map((row) => `${row.englishTerm}: ${row.totalCount}`).join('; ')} dòng
        </div>
      ) : null}
      {glossarySeedPreview.skippedAmbiguous?.length ? (
        <div className="mt-2">
          <span className="font-black">Bỏ qua vì mơ hồ:</span>{' '}
          {glossarySeedPreview.skippedAmbiguous.map((entry) => entry.englishTerm).join(', ')}
        </div>
      ) : null}
    </div>
  );
}
