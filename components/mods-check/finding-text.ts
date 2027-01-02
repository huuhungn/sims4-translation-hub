import type { Finding } from '@/domain/stbl/mods-check';

export interface FindingText {
  title: string;
  /** what the player sees in the game */
  what: string;
  fix: string;
  /** names of `file` and `other` */
  fileLabel: string;
  otherLabel: string;
}

const BROKEN = {
  file: {
    title: 'Tệp hỏng',
    what: 'Không mở được tệp này: tệp bị cụt, bị hỏng hoặc không phải gói mod của The Sims 4.',
    fix: 'Tải lại tệp từ nguồn gốc rồi chép đè lên.',
  },
  table: {
    title: 'Bảng chữ bị hỏng',
    what: 'Tệp mở được nhưng có bảng chữ bên trong bị hỏng, nên chữ trong đó có thể không hiện.',
    fix: 'Tải lại tệp từ nguồn gốc rồi chép đè lên.',
  },
  locked: {
    title: 'Không đọc được tệp',
    what: 'Trình duyệt không đọc được tệp này, có thể vì game đang mở hoặc tệp vừa bị dời đi.',
    fix: 'Đóng game rồi kiểm tra lại.',
  },
};

const HIDDEN_FIX = 'tệp tiếng Việt cùng thư mục với mod gốc và thêm dấu ! vào đầu tên tệp (nhiều dấu ! hơn tên tệp của mod gốc), hoặc chuyển tệp vào Mods\\Overrides.';

const count = (value: number) => value.toLocaleString('vi-VN');

export function describeFinding(finding: Finding): FindingText {
  switch (finding.kind) {
    case 'broken':
      return { ...BROKEN[finding.reason], fileLabel: 'Tệp', otherLabel: '' };
    case 'hidden':
      if (finding.guessed) {
        return {
          title: 'Bản dịch có thể không hiện',
          what: `Mod gốc cũng có bảng chữ này. Với tên và chỗ để hai tệp như hiện giờ, chưa rõ game dùng bản nào, nên ${count(finding.keys)} câu tiếng Việt có thể không hiện.`,
          fix: `Nếu vào game đã thấy tiếng Việt thì không cần làm gì. Nếu chưa, để ${HIDDEN_FIX}`,
          fileLabel: 'Tệp tiếng Việt',
          otherLabel: 'Mod gốc',
        };
      }
      return {
        title: 'Bản dịch không hiện',
        what: `Game dùng bảng chữ của mod gốc, nên ${count(finding.keys)} câu tiếng Việt trong tệp này không hiện.`,
        fix: `Để ${HIDDEN_FIX}`,
        fileLabel: 'Tệp tiếng Việt',
        otherLabel: 'Mod gốc',
      };
    case 'missing':
      return {
        title: 'Bản dịch thiếu câu',
        what: `Tệp tiếng Việt thay cả bảng chữ của mod nhưng thiếu ${count(finding.keys)} câu, nên các câu đó ${finding.guessed ? 'có thể ' : ''}bị trống trong game.`,
        fix: `Tìm bản dịch khớp với phiên bản mod đang dùng. ${finding.guessed ? '' : finding.droppable.length > 0 ? 'Nếu chưa có, tạm bỏ tệp tiếng Việt này ra khỏi Mods, mod sẽ trở lại tiếng Anh.' : 'Đừng xóa tệp tiếng Việt này, vì trong đó còn nội dung khác.'}`.trim(),
        fileLabel: 'Tệp tiếng Việt',
        otherLabel: 'Mod gốc',
      };
    case 'uncertain':
      return {
        title: 'Chưa chắc hiện tiếng Việt',
        what: `${count(finding.keys)} câu có ở cả bản dịch và mod gốc nhưng nằm trong hai bảng chữ khác nhau, nên game hiện câu nào là may rủi.`,
        fix: 'Tìm bản dịch làm cho đúng phiên bản mod đang dùng.',
        fileLabel: 'Tệp tiếng Việt',
        otherLabel: 'Mod gốc',
      };
    case 'duplicate':
      return {
        title: 'Tệp bị trùng',
        what: [`Cả ${count(finding.keys)} câu của tệp này đã có y hệt trong tệp kia.`, lostText(finding)].filter(Boolean).join(' '),
        fix: 'Bỏ tệp ghi "Nên bỏ" ra khỏi Mods.',
        fileLabel: 'Nên bỏ',
        otherLabel: 'Giữ lại',
      };
    case 'overlap': {
      const shared =
        finding.keys === 0
          ? 'Hai tệp dùng chung một bảng chữ nhưng không có câu nào chung.'
          : `Hai tệp có chung ${count(finding.keys)} câu, ${finding.different > 0 ? `trong đó ${count(finding.different)} câu khác chữ` : 'chữ giống hệt nhau'}.`;
      const shownText = finding.winner
        ? `Với bảng chữ trùng nhau, game ${finding.guessed ? 'có lẽ ' : ''}chỉ dùng bản trong ${finding.winner}.`
        : finding.different > 0 && 'Các câu này nằm trong hai bảng chữ khác nhau, nên game hiện câu nào là may rủi.';
      return {
        title: 'Hai bản dịch chồng nhau',
        what: [shared, shownText, lostText(finding)].filter(Boolean).join(' '),
        fix: finding.severity === 'info' ? 'Không cần làm gì.' : overlapFix(finding),
        fileLabel: 'Tệp 1',
        otherLabel: 'Tệp 2',
      };
    }
  }
}

function overlapFix({ droppable, file, winner }: Finding & { kind: 'overlap' | 'duplicate' }): string {
  if (droppable.length === 2) return 'Giữ bản mới hơn và bỏ tệp kia ra khỏi Mods.';
  if (droppable.length === 1) {
    const [spare, kept] = droppable[0] === file ? ['Tệp 1', 'Tệp 2'] : ['Tệp 2', 'Tệp 1'];
    return `Nếu muốn dùng câu chữ của ${kept}, bỏ ${spare} ra khỏi Mods. Đừng xóa ${kept}, vì làm vậy có thể mất bản dịch đang hiện hoặc nội dung khác.`;
  }
  const keepBoth = 'Đừng xóa tệp nào, vì bỏ tệp nào cũng có thể làm mất bản dịch đang hiện hoặc nội dung riêng.';
  return winner
    ? `${keepBoth} Muốn ưu tiên tệp nào thì để hai tệp cùng thư mục rồi thêm dấu ! vào đầu tên tệp đó (nhiều dấu ! hơn tệp kia).`
    : `${keepBoth} Nếu chữ hiện ra vẫn đúng ý thì không cần làm gì.`;
}

function lostText({ lost, guessed }: { lost: number; guessed?: true }) {
  return lost > 0 && `${count(lost)} câu chỉ có trong bảng chữ bị thay, nên ${guessed ? 'có thể ' : ''}đang bị trống trong game.`;
}
