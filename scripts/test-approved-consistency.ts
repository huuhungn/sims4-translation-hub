import assert from 'node:assert/strict';
import {
  APPROVED_CONSISTENCY_DISMISSAL_ID_PATTERN,
  APPROVED_CONSISTENCY_MAX_DISMISSALS,
  APPROVED_CONSISTENCY_MAX_GROUPS,
  APPROVED_CONSISTENCY_MAX_IDS,
  appendDismissalId,
  approvedConsistencyDismissalId,
  approvedConsistencyFingerprint,
  buildApprovedConsistencyGroups,
  buildApprovedReusedGroups,
  listWithDismissalReset,
  parseDismissalIds,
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
const saveId = approvedConsistencyDismissalId(saveGroup);
const dismissedSave = [saveId];
assert.match(saveId, APPROVED_CONSISTENCY_DISMISSAL_ID_PATTERN);
assert.equal(approvedConsistencyDismissalId({ ...saveGroup }), saveId); // deterministic
assert.notEqual(approvedConsistencyDismissalId(cancelGroup), saveId);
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
split = partitionDismissedGroups(groups, []);
assert.equal(split.visible.length, 2);
assert.equal(split.dismissed.length, 0);
assert.equal(partitionDismissedGroups(groups, new Set([saveId])).dismissed.length, 1); // Set input works too

// Ids stay fixed-length for huge keys and fingerprints, so stored state can never exceed the route limits.
const hugeGroup = {
  ...saveGroup,
  key: 'k'.repeat(5000),
  variants: [{ ...saveGroup.variants[0], vietnameseText: 'ư'.repeat(5000) }, saveGroup.variants[1]],
};
const hugeId = approvedConsistencyDismissalId(hugeGroup);
assert.match(hugeId, APPROVED_CONSISTENCY_DISMISSAL_ID_PATTERN);
assert.ok(approvedConsistencyFingerprint(hugeGroup).length > 5000);
assert.equal(partitionDismissedGroups([hugeGroup], [hugeId]).dismissed.length, 1);

// Stored data: 5001 ids keep the newest 5000; the old map format and malformed entries are ignored.
const candidateIds = Array.from({ length: APPROVED_CONSISTENCY_MAX_DISMISSALS + 1 }, (_, index) =>
  `${index.toString(16).padStart(14, '0')}:${'a'.repeat(14)}`
);
const storedIds = parseDismissalIds(candidateIds);
assert.equal(storedIds.length, APPROVED_CONSISTENCY_MAX_DISMISSALS);
assert.equal(storedIds[0], candidateIds[1]);
assert.equal(appendDismissalId(candidateIds.slice(1), saveId).length, APPROVED_CONSISTENCY_MAX_DISMISSALS);
assert.equal(appendDismissalId(candidateIds.slice(1), saveId).at(-1), saveId);
assert.equal(appendDismissalId(candidateIds.slice(1), saveId)[0], candidateIds[2]); // oldest dropped
assert.deepEqual(appendDismissalId([saveId, hugeId], saveId), [hugeId, saveId]); // re-adding moves it to the end
assert.deepEqual(parseDismissalIds({ save: saveFingerprint }), []);
assert.deepEqual(parseDismissalIds([saveId, 7, 'nope', `${'A'.repeat(14)}:${'a'.repeat(14)}`]), [saveId]);
assert.deepEqual(parseDismissalIds(null), []);

// Cap order (as in the service): uncapped build, dismissals filtered, then the cap, so a dismissed group frees a slot.
const total = APPROVED_CONSISTENCY_MAX_GROUPS + 1;
const bigRows = Array.from({ length: total }, (_, index) => [
  row(`g${String(index).padStart(3, '0')}`, 'A', Array.from({ length: total - index }, (_, id) => index * 1000 + id), ['P']),
  row(`g${String(index).padStart(3, '0')}`, 'B', [index * 1000 + 999], ['P']),
]).flat();
const bigGroups = buildApprovedConsistencyGroups(bigRows, Infinity);
assert.equal(bigGroups.length, total);
assert.equal(buildApprovedConsistencyGroups(bigRows).length, APPROVED_CONSISTENCY_MAX_GROUPS);
const bigSplit = partitionDismissedGroups(bigGroups, [approvedConsistencyDismissalId(bigGroups[0])]);
const visibleCapped = bigSplit.visible.slice(0, APPROVED_CONSISTENCY_MAX_GROUPS);
assert.equal(visibleCapped.length, APPROVED_CONSISTENCY_MAX_GROUPS);
assert.equal(visibleCapped.at(-1)?.key, bigGroups[total - 1].key); // the 201st is now reachable
assert.equal(bigSplit.dismissed.length, 1);

// Reused check: the swapped rows carry the Vietnamese text as key and the English source as variant.
const reusedRow = (target: string, source: string, translationIds: number[], packs = ['BASE_GAME']) => ({
  key: target,
  englishText: target,
  vietnameseText: source,
  translationIds,
  packs,
});
const doorRows = [
  reusedRow('Cánh cửa đang mở', 'The door is open.', [1, 2]),
  reusedRow('Cánh cửa đang mở', 'The gate is open.', [3], ['EP01']),
];
const [door] = buildApprovedReusedGroups(doorRows);
assert.deepEqual(door, {
  key: 'Cánh cửa đang mở',
  englishText: 'Cánh cửa đang mở',
  totalCount: 3,
  variants: [
    { vietnameseText: 'The door is open.', normalizedText: 'the door is open.', count: 2, translationIds: [1, 2], packs: ['BASE_GAME'] },
    { vietnameseText: 'The gate is open.', normalizedText: 'the gate is open.', count: 1, translationIds: [3], packs: ['EP01'] },
  ],
});
// Case and spacing variants of one source are one source: alone they form no group, beside another they merge.
const spellings = [
  reusedRow('Cánh cửa đang mở', 'the  door is\nopen. ', [4]),
  reusedRow('Cánh cửa đang mở', 'THE DOOR IS OPEN.', [5]),
];
assert.deepEqual(buildApprovedReusedGroups([doorRows[0], ...spellings]), []);
const [mergedDoor] = buildApprovedReusedGroups([...doorRows, ...spellings]);
assert.deepEqual(mergedDoor.variants.map((variant) => variant.count), [4, 1]);
assert.deepEqual(buildApprovedReusedGroups([...spellings, ...doorRows].reverse()), [mergedDoor]); // row order does not matter
// A line break stored as the characters backslash and n is spacing too, in the sources and in the word count.
assert.deepEqual(buildApprovedReusedGroups([doorRows[0], reusedRow('Cánh cửa đang mở', 'The door\\n is\\r\\nopen.', [6])]), []);
assert.equal(buildApprovedReusedGroups([reusedRow('Mở\\ncửa\\nra', 'Open up', [6]), reusedRow('Mở\\ncửa\\nra', 'Open the door', [7])]).length, 1);
// Fewer than 3 words is skipped, and tags or variables are not words.
for (const target of ['Mở cửa', 'Mở <b>cửa</b> {0.String}']) {
  assert.deepEqual(buildApprovedReusedGroups([reusedRow(target, 'Open door', [6]), reusedRow(target, 'Open the gate', [7])]), []);
}
// Same caps as the first check.
const manyReused = Array.from({ length: APPROVED_CONSISTENCY_MAX_GROUPS + 1 }, (_, index) => [
  reusedRow(`Bản dịch số ${index}`, 'One', manyIds),
  reusedRow(`Bản dịch số ${index}`, 'Two', [999]),
]).flat();
assert.equal(buildApprovedReusedGroups(manyReused).length, APPROVED_CONSISTENCY_MAX_GROUPS);
assert.equal(buildApprovedReusedGroups(manyReused, Infinity).length, APPROVED_CONSISTENCY_MAX_GROUPS + 1);
assert.equal(buildApprovedReusedGroups(manyReused)[0].variants[0].translationIds.length, APPROVED_CONSISTENCY_MAX_IDS);
// A dismissed group stays away while its sources are the same, in any spelling, and comes back with a new one.
const dismissedDoor = [approvedConsistencyDismissalId(door)];
const doorAgain = buildApprovedReusedGroups([...doorRows, reusedRow('Cánh cửa đang mở', 'The door is open.', [8], ['GP02'])]);
assert.equal(partitionDismissedGroups(doorAgain, dismissedDoor).dismissed.length, 1);
assert.equal(partitionDismissedGroups([mergedDoor], dismissedDoor).dismissed.length, 1);
const doorChanged = buildApprovedReusedGroups([...doorRows, reusedRow('Cánh cửa đang mở', 'The window is open.', [9])]);
assert.equal(partitionDismissedGroups(doorChanged, dismissedDoor).visible.length, 1);

// A 400 on stored dismissals resets them once and lists again; nothing else retries.
async function checkDismissalReset() {
  const stored = [approvedConsistencyDismissalId(bigGroups[0])];
  const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });
  const run = async (dismissals: string[], failures: Array<number | null>) => {
    const calls: string[][] = [];
    let resets = 0;
    const listing = listWithDismissalReset(
      dismissals,
      async (sent) => {
        calls.push(sent);
        const status = failures[calls.length - 1];
        if (status) throw httpError(status);
        return 'listing';
      },
      () => {
        resets += 1;
      }
    );
    const outcome = await listing.then(
      (value) => ({ value, error: null as Error | null }),
      (error: Error) => ({ value: null, error })
    );
    return { ...outcome, calls, resets };
  };

  assert.deepEqual(await run(stored, [null]), { value: 'listing', error: null, calls: [stored], resets: 0 });
  assert.deepEqual(await run(stored, [400, null]), { value: 'listing', error: null, calls: [stored, []], resets: 1 });

  const retryFails = await run(stored, [400, 400]);
  assert.equal(retryFails.error?.message, 'HTTP 400');
  assert.deepEqual([retryFails.calls, retryFails.resets], [[stored, []], 1]);

  const serverError = await run(stored, [500]);
  assert.equal(serverError.error?.message, 'HTTP 500');
  assert.deepEqual([serverError.calls, serverError.resets], [[stored], 0]);

  const emptyRejected = await run([], [400]);
  assert.equal(emptyRejected.error?.message, 'HTTP 400');
  assert.deepEqual([emptyRejected.calls, emptyRejected.resets], [[[]], 0]);
}

checkDismissalReset().then(() => console.log('approved consistency tests passed'));
