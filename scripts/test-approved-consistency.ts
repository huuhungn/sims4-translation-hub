import assert from 'node:assert/strict';
import {
  APPROVED_CONSISTENCY_MAX_GROUPS,
  APPROVED_CONSISTENCY_MAX_IDS,
  approvedConsistencyFingerprint,
  buildApprovedConsistencyGroups,
  partitionDismissedGroups,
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

// Dismissal: keyed by group key + fingerprint of the distinct Vietnamese variants.
const saveGroup = groups.find((group) => group.key === 'save')!;
const cancelGroup = groups.find((group) => group.key === 'cancel')!;
const saveFingerprint = approvedConsistencyFingerprint(saveGroup);
assert.equal(saveFingerprint, JSON.stringify(['Lưu', 'Lưu lại'])); // sorted, counts ignored
const dismissedSave = { [saveGroup.key]: saveFingerprint };
let split = partitionDismissedGroups(groups, dismissedSave);
assert.deepEqual(split.dismissed.map((group) => group.key), ['save']);
assert.deepEqual(split.visible.map((group) => group.key), ['cancel']);
// More rows with the same variants stay dismissed; a new variant brings the group back.
const moreRows = buildApprovedConsistencyGroups([
  row('save', 'Lưu', [10, 30], ['EP01']),
  row('save', 'Lưu lại', [11], ['BASE_GAME']),
]);
assert.equal(partitionDismissedGroups(moreRows, dismissedSave).dismissed.length, 1);
const newVariant = buildApprovedConsistencyGroups([
  row('save', 'Lưu', [10], ['EP01']),
  row('save', 'Lưu lại', [11], ['BASE_GAME']),
  row('save', 'Ghi', [12], ['GP02']),
]);
assert.equal(partitionDismissedGroups(newVariant, dismissedSave).visible.length, 1);
// No dismissals, other keys, and prototype keys never match.
split = partitionDismissedGroups(groups, {});
assert.equal(split.visible.length, 2);
assert.equal(split.dismissed.length, 0);
assert.equal(partitionDismissedGroups([{ ...cancelGroup, key: 'toString' }], {}).visible.length, 1);

// Cap order (as in the service): uncapped build, dismissals filtered, then the cap, so a dismissed group frees a slot.
const total = APPROVED_CONSISTENCY_MAX_GROUPS + 1;
const bigRows = Array.from({ length: total }, (_, index) => [
  row(`g${String(index).padStart(3, '0')}`, 'A', Array.from({ length: total - index }, (_, id) => index * 1000 + id), ['P']),
  row(`g${String(index).padStart(3, '0')}`, 'B', [index * 1000 + 999], ['P']),
]).flat();
const bigGroups = buildApprovedConsistencyGroups(bigRows, Infinity);
assert.equal(bigGroups.length, total);
assert.equal(buildApprovedConsistencyGroups(bigRows).length, APPROVED_CONSISTENCY_MAX_GROUPS);
const bigSplit = partitionDismissedGroups(bigGroups, { [bigGroups[0].key]: approvedConsistencyFingerprint(bigGroups[0]) });
const visibleCapped = bigSplit.visible.slice(0, APPROVED_CONSISTENCY_MAX_GROUPS);
assert.equal(visibleCapped.length, APPROVED_CONSISTENCY_MAX_GROUPS);
assert.equal(visibleCapped.at(-1)?.key, bigGroups[total - 1].key); // the 201st is now reachable
assert.equal(bigSplit.dismissed.length, 1);

console.log('approved consistency tests passed');
