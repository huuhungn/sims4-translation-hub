// Shared by the CI test and the local SQL parity check: each pair must get the same answer from
// getReviewSignals (row badges) and buildReviewSignalWhere (server filter).
export const REVIEW_SIGNAL_FIXTURES: Array<[source: string, target: string]> = [
  ['Simoleons', 'Simoleons'],
  [' Bella Goth ', 'Bella Goth'],
  ['Cancel', 'cancel'],
  ['Cancel', 'CANCEL '],
  ['100', '100'],
  ['{0.Number}', '{0.Number}'],
  ['Cancel', ''],
  ['', ''],
  ['Ask about Career', 'Hỏi về sự nghiệp của Sim kia, cùng mọi chuyện ở chỗ làm'],
  ['Go', 'Đi làm thôi'],
  ['{0.SimFirstName} is Inspired', '{0.SimFirstName} đang Có Cảm Hứng'],
  ['Go to work in town', 'Đi làm ở thị trấn'.normalize('NFD')],
  ['Go to Work', 'Đi làm'.normalize('NFD')],
  ['Café', 'Café'.normalize('NFD')],
  ['<b>Hi</b>', '<b>Xin chào bạn thân mến của tôi ơi, hôm nay thế nào</b>'],
  ['Hi\\n', 'Xin chào bạn thân mến của tôi ơi\\n\\n\\n\\n\\n\\n'],
  ['{0.SimFirstName}', '{0.SimFirstName} đang rất vui vẻ và hạnh phúc hôm nay'],
  ['Short', 'Một bản dịch dài đúng hai mươi bốn ký'],
  ['Twelve chars', 'Dài gấp 1.8 lần đúng ngưỡng!'],
];
