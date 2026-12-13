// Shared by the CI test (which checks `expect` against getReviewSignals, the row badge logic) and the local SQL parity
// check (which checks buildReviewSignalWhere, the server filter, gives the same answer).
// `source` is the current English text (lot51 source). `savedEnglish`, when set, is the older translations.english_text
// of a row whose English changed after the translation was saved: the filter must use `source`, like the badge does.
export type ReviewSignalFixture = {
  source: string | null;
  savedEnglish?: string;
  target: string;
  expect: Array<'long_target' | 'same_as_source'>;
};

const NBSP = ' ';
const NARROW_NBSP = ' ';

export const REVIEW_SIGNAL_FIXTURES: ReviewSignalFixture[] = [
  { source: 'Simoleons', target: 'Simoleons', expect: ['same_as_source'] },
  { source: ' Bella Goth ', target: 'Bella Goth', expect: ['same_as_source'] },
  { source: 'Cancel', target: 'cancel', expect: ['same_as_source'] },
  { source: 'Cancel', target: 'CANCEL ', expect: ['same_as_source'] },
  { source: '100', target: '100', expect: [] },
  { source: '{0.Number}', target: '{0.Number}', expect: [] },
  { source: 'Cancel', target: '', expect: [] },
  { source: '', target: '', expect: [] },
  { source: 'Ask about Career', target: 'Hỏi về sự nghiệp của Sim kia, cùng mọi chuyện ở chỗ làm', expect: ['long_target'] },
  { source: 'Go', target: 'Đi làm thôi', expect: [] },
  { source: '{0.SimFirstName} is Inspired', target: '{0.SimFirstName} đang Có Cảm Hứng', expect: [] },
  { source: 'Go to work in town', target: 'Đi làm ở thị trấn'.normalize('NFD'), expect: [] },
  { source: 'Café', target: 'Café'.normalize('NFD'), expect: ['same_as_source'] },
  { source: '<b>Hi</b>', target: '<b>Xin chào bạn thân mến của tôi ơi, hôm nay thế nào</b>', expect: ['long_target'] },
  { source: '{0.SimFirstName}', target: '{0.SimFirstName} đang rất vui vẻ và hạnh phúc hôm nay', expect: [] },
  { source: 'Twelve chars', target: 'Bản dịch dài đúng hai mươi hai', expect: ['long_target'] },
  // NBSP and other Unicode spaces: JS trim() removes them, Postgres \s does not.
  { source: `${NBSP}Bella Goth${NBSP}`, target: 'Bella Goth', expect: ['same_as_source'] },
  { source: 'Bella Goth', target: `Bella Goth${NARROW_NBSP}`, expect: ['same_as_source'] },
  { source: 'Hi', target: `${NBSP.repeat(30)}Xin chào${NBSP.repeat(30)}`, expect: [] },
  // Upper-case Vietnamese letters with marks: lower() must fold them like JS toLowerCase().
  { source: 'Đi Làm Café', target: 'ĐI LÀM CAFÉ', expect: ['same_as_source'] },
  { source: 'Đi Làm Café', target: 'ĐI LÀM CAFÉ'.normalize('NFD'), expect: ['same_as_source'] },
  // The English changed after the translation was saved: compare with the current English, not the saved one.
  { source: 'Open the Door', savedEnglish: 'Open Door', target: 'Open the Door', expect: ['same_as_source'] },
  { source: 'Open the Door', savedEnglish: 'Mở cửa', target: 'Mở cửa', expect: [] },
  { source: 'Go', savedEnglish: 'Go to the park and walk the dog today', target: 'Đi dạo công viên cùng chú chó hôm nay', expect: ['long_target'] },
  // No lot51 source (custom mod rows): the saved English text is the source.
  { source: null, savedEnglish: 'Simoleons', target: 'Simoleons', expect: ['same_as_source'] },
];

// The source the row and its badge use: the current English when there is one, else the saved English.
export function fixtureRowSource(fixture: ReviewSignalFixture): string {
  return fixture.source ?? fixture.savedEnglish ?? '';
}
