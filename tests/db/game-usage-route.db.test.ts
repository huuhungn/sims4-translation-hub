import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NextRequest } from 'next/server';
import { db } from '@/db';
import { gameStringContexts } from '@/db/schema';
import { GET } from '../../app/api/workspace/game-usage/route';
import { registerTestDatabaseHooks } from './harness';

registerTestDatabaseHooks();

const get = async (key: string) => {
  const response = await GET(new NextRequest(`http://localhost/api/workspace/game-usage?key=${key}`));
  return { status: response.status, body: await response.json() };
};

test('the route gives the uses and the gender slots of a known key, and null for any other key', async () => {
  const use = { kind: 'simdata', class: 'Buff', type: '', name: 'buff_Test', field: 'buff_name', pack: 'EP01' } as const;
  await db.insert(gameStringContexts).values({
    stringKey: '0x0000ABCD',
    contexts: [use],
    genderSlots: [0],
    genderLocales: ['FRE_FR'],
    gameVersion: '1.0',
  });

  assert.deepEqual(await get('0x0000abcd'), {
    status: 200,
    body: { success: true, data: { contexts: [use], genderSlots: [0], genderLocales: ['FRE_FR'] } },
  });
  assert.deepEqual(await get('0x00000001'), { status: 200, body: { success: true, data: null } });
  assert.deepEqual(await get('not-a-key'), { status: 200, body: { success: true, data: null } });
});
