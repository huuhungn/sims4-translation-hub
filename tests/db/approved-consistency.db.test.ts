// The two approved-text checks over the same seed, through the list route: "inconsistent" (one English source, several
// Vietnamese texts) and "reused" (one Vietnamese text, several English sources). Only approved rows ever count.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NextRequest } from 'next/server';
import { approvedConsistencyDismissalId } from '@/lib/approved-consistency';
import { listApprovedConsistencyGroups, listApprovedReusedGroups } from '@/services/approved-consistency.service';
import { POST as listRoute } from '../../app/api/workspace/approved-consistency/list/route';
import { registerTestDatabaseHooks } from './harness';
import { seedTranslations } from './seed';

registerTestDatabaseHooks();

const OPEN = 'Cánh cửa đang mở';

async function seedChecks() {
  const rows = await seedTranslations([
    { status: 'approved', englishText: 'The door is open.', vietnameseText: OPEN },
    { status: 'approved', englishText: 'the door  is open.', vietnameseText: OPEN },
    { status: 'approved', englishText: 'The gate is open.', vietnameseText: ` ${OPEN} `, sourceScopeKey: 'EP01' },
    { status: 'needs_review', englishText: 'The window is open.', vietnameseText: OPEN },
    { status: 'human_edited', englishText: 'The box is open.', vietnameseText: OPEN },
    // Same source in two spellings only, a short label, another locale and an empty text: no reused group.
    { status: 'approved', englishText: 'Close it now', vietnameseText: 'Đóng nó lại ngay' },
    { status: 'approved', englishText: 'CLOSE IT NOW', vietnameseText: 'Đóng nó lại ngay' },
    { status: 'approved', englishText: 'Save', vietnameseText: 'Lưu lại' },
    { status: 'approved', englishText: 'Keep', vietnameseText: 'Lưu lại' },
    { status: 'approved', englishText: 'The lid is open.', vietnameseText: OPEN, targetLocale: 'fr' },
    { status: 'approved', englishText: 'Blank one', vietnameseText: ' ' },
    { status: 'approved', englishText: 'Blank two', vietnameseText: ' ' },
    // The only inconsistent source.
    { status: 'approved', englishText: 'Save', vietnameseText: 'Lưu' },
    { status: 'needs_review', englishText: 'Keep', vietnameseText: 'Giữ' },
  ]);
  return rows.map((row) => row.id);
}

async function callList(body: unknown) {
  const response = await listRoute(
    new NextRequest('http://localhost/api/workspace/approved-consistency/list', { method: 'POST', body: JSON.stringify(body) }),
  );
  return { status: response.status, body: await response.json() };
}

test('the reused check groups only approved rows of one Vietnamese text with different English sources', async () => {
  const ids = await seedChecks();
  const listing = await listApprovedReusedGroups();
  assert.equal(listing.visibleTotal, 1);
  const [group] = listing.groups;
  assert.equal(group.key, OPEN);
  assert.equal(group.totalCount, 3);
  assert.deepEqual(
    group.variants.map((variant) => [variant.vietnameseText.toLowerCase().replace(/\s+/g, ' '), [...variant.translationIds].sort((a, b) => a - b), variant.packs]),
    [
      ['the door is open.', [ids[0], ids[1]], ['BASE_GAME']],
      ['the gate is open.', [ids[2]], ['EP01']],
    ],
  );

  const dismissed = await listApprovedReusedGroups([approvedConsistencyDismissalId(group)]);
  assert.deepEqual([dismissed.visibleTotal, dismissed.dismissedTotal], [0, 1]);
});

test('the inconsistent check answers as before, and the route uses it unless `check` says reused', async () => {
  const ids = await seedChecks();
  const inconsistent = {
    groups: [
      {
        key: 'Save',
        englishText: 'Save',
        totalCount: 2,
        variants: [
          { vietnameseText: 'Lưu', count: 1, translationIds: [ids[12]], packs: ['BASE_GAME'] },
          { vietnameseText: 'Lưu lại', count: 1, translationIds: [ids[7]], packs: ['BASE_GAME'] },
        ],
      },
    ],
    dismissedGroups: [],
    visibleTotal: 1,
    dismissedTotal: 0,
  };
  assert.equal(JSON.stringify(await listApprovedConsistencyGroups()), JSON.stringify(inconsistent));

  const plain = await callList({ dismissed: [] });
  assert.equal(plain.status, 200);
  assert.equal(JSON.stringify(plain.body.data), JSON.stringify(inconsistent));
  assert.deepEqual(await callList({ dismissed: [], check: 'inconsistent' }), plain);
  assert.deepEqual((await callList({ dismissed: [], check: 'reused' })).body.data, await listApprovedReusedGroups());
  assert.equal((await callList({ dismissed: [], check: 'other' })).status, 400);
});
