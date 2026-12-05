import assert from 'node:assert/strict';
import {
  APPROVED_CONSISTENCY_MAX_IDS,
  buildApprovedConsistencyGroups,
  planApprovedConsistencyUpdate,
} from '../lib/approved-consistency';

const row = (key: string, vietnameseText: string, translationIds: number[], packs: string[]) => ({
  key,
  englishText: key.toUpperCase(),
  vietnameseText,
  translationIds,
  packs,
});

// A key with a single Vietnamese text is not a conflict.
assert.deepEqual(buildApprovedConsistencyGroups([row('ok', 'Đồng ý', [1, 2], ['BASE_GAME', 'EP01'])]), []);

// Conflicts: variants sorted by row count, groups sorted by total rows, packs deduped and sorted.
const groups = buildApprovedConsistencyGroups([
  row('save', 'Lưu', [10], ['EP01']),
  row('save', 'Lưu lại', [11, 12, 13], ['GP02', 'BASE_GAME']),
  row('save', 'Lưu lại', [14], ['BASE_GAME']),
  row('cancel', 'Hủy', [20, 21], ['BASE_GAME']),
  row('cancel', 'Huỷ', [22, 23, 24, 25, 26], ['EP01']),
  row('solo', 'Một', [30, 31], []),
]);

assert.deepEqual(
  groups.map((group) => [group.key, group.totalCount]),
  [
    ['cancel', 7],
    ['save', 5],
  ]
);
assert.equal(groups[1].englishText, 'SAVE');
assert.deepEqual(groups[1].variants, [
  { vietnameseText: 'Lưu lại', count: 4, translationIds: [11, 12, 13, 14], packs: ['BASE_GAME', 'GP02'] },
  { vietnameseText: 'Lưu', count: 1, translationIds: [10], packs: ['EP01'] },
]);

// Group limit and per-variant id cap.
const many = Array.from({ length: 5 }, (_, index) => [
  row(`k${index}`, 'A', [index * 1000 + 1], ['P']),
  row(`k${index}`, 'B', [index * 1000 + 2], ['P']),
]).flat();
assert.equal(buildApprovedConsistencyGroups(many, 3).length, 3);

const manyIds = Array.from({ length: APPROVED_CONSISTENCY_MAX_IDS + 20 }, (_, index) => index + 1);
const [capped] = buildApprovedConsistencyGroups([row('big', 'A', manyIds, ['P']), row('big', 'B', [999], ['P'])]);
assert.equal(capped.variants[0].translationIds.length, APPROVED_CONSISTENCY_MAX_IDS);
assert.equal(capped.variants[0].count, manyIds.length);

// Update plan: only rows that differ change; a text that is not a current variant is refused.
const planRows = [
  { id: 1, vietnameseText: 'Lưu' },
  { id: 2, vietnameseText: 'Lưu lại' },
  { id: 3, vietnameseText: 'Lưu lại' },
];
assert.deepEqual(planApprovedConsistencyUpdate(planRows, 'Lưu lại'), { idsToChange: [1] });
assert.deepEqual(planApprovedConsistencyUpdate(planRows, 'Lưu'), { idsToChange: [2, 3] });
assert.equal(planApprovedConsistencyUpdate(planRows, 'Ghi'), null);
assert.equal(planApprovedConsistencyUpdate([], 'Lưu'), null);

console.log('approved consistency tests passed');
