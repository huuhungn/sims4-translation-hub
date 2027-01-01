import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NextRequest } from 'next/server';
import { db } from '@/db';
import { gameStringContexts } from '@/db/schema';
import { GET } from '../../app/api/workspace/game-object/route';
import { registerTestDatabaseHooks } from './harness';
import { seedTranslations } from './seed';

registerTestDatabaseHooks();

const get = async (query: Record<string, string>) => {
  const response = await GET(new NextRequest(`http://localhost/api/workspace/game-object?${new URLSearchParams(query)}`));
  assert.equal(response.status, 200);
  return (await response.json()).data as Array<{ stringKey: string; field: string; vietnameseText: string }>;
};

test('the route lists the strings of one object once each, and nothing for another object', async () => {
  const use = (name: string, field: string) => ({ kind: 'simdata' as const, class: 'Buff', type: '', name, field, pack: 'EP01' });
  await seedTranslations([
    { instanceId: '0x00000001', dlcTag: 'EP01', englishText: 'Tired', vietnameseText: 'Mệt' },
    { instanceId: '0x00000002', dlcTag: 'EP01', englishText: 'Needs sleep.', vietnameseText: 'Cần ngủ.' },
    { instanceId: '0x00000003', dlcTag: 'EP01', englishText: 'Happy', vietnameseText: 'Vui' },
  ]);
  await db.insert(gameStringContexts).values([
    { stringKey: '0x00000001', contexts: [use('buff_Tired', 'buff_name'), use('buff_Tired', 'buff_reason'), use('buff_Other', 'buff_name')], gameVersion: '1.0' },
    { stringKey: '0x00000002', contexts: [use('buff_Tired', 'buff_description')], gameVersion: '1.0' },
    { stringKey: '0x00000003', contexts: [use('buff_Happy', 'buff_name')], gameVersion: '1.0' },
  ]);

  const rows = await get({ class: 'Buff', name: 'buff_Tired' });
  assert.deepEqual(rows.map((row) => [row.stringKey, row.field, row.vietnameseText]).sort(), [
    ['0x00000001', 'buff_name', 'Mệt'],
    ['0x00000002', 'buff_description', 'Cần ngủ.'],
  ]);
  assert.deepEqual(await get({ class: 'Trait', name: 'buff_Tired' }), []);
  assert.deepEqual(await get({ class: "Buff' or 1=1 --", name: '"]' }), []);
  assert.deepEqual(await get({}), []);
});
