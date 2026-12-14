import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { writeStblPackage } from '../lib/package-writer';
import { writeStbl } from '../lib/stbl-writer';

/**
 * Input checks of POST /api/workspace/export (a mod's override export). Every case here is refused before any
 * database query; postgres.js connects lazily, so a placeholder URL is enough. The route's imports validate the app's
 * env (admin password and the like), which these checks never use.
 */
process.env.DATABASE_URL ||= 'postgresql://placeholder:placeholder@127.0.0.1:1/placeholder';
process.env.SKIP_ENV_VALIDATION ||= '1';

const FILE_ID = '8f1962d9-2302-472e-8bf0-54b9909fa412';

async function post(fields: Record<string, string | File>) {
  const { POST } = await import('../app/api/workspace/export/route');
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  const response = await POST(new NextRequest('http://localhost/api/workspace/export', { method: 'POST', body: form }));
  const body = (await response.json()) as { success: boolean; error?: { message?: string } };
  return { status: response.status, message: body.error?.message ?? '' };
}

const modFile = (name: string, bytes: number[] | Uint8Array) => new File([new Uint8Array(bytes)], name);

async function main() {
  let result = await post({ mod: modFile('mod.package', [1]) });
  assert.equal(result.status, 400, 'file_id is required');

  result = await post({ file_id: 'not-a-uuid', mod: modFile('mod.package', [1]) });
  assert.equal(result.status, 400, 'file_id must be a UUID');

  result = await post({ file_id: FILE_ID });
  assert.equal(result.status, 400, 'the mod package is required');

  result = await post({ file_id: FILE_ID, mod: modFile('mod.ts4script', [1]) });
  assert.equal(result.status, 400, 'only a .package is accepted');

  result = await post({ file_id: FILE_ID, mod: modFile('mod.package', []) });
  assert.equal(result.status, 400, 'an empty file is refused');

  // Read before the database is touched: a file that is not a package is a client error, not a server one.
  result = await post({ file_id: FILE_ID, mod: modFile('broken.package', [1, 2, 3, 4]) });
  assert.equal(result.status, 400, 'a file that is not a DBPF package is refused');
  assert.match(result.message, /broken\.package is not a readable \.package/);

  // A real package whose only table is French (locale byte 0x0B): nothing to override.
  const frenchOnly = writeStblPackage([
    { stbl: writeStbl([{ instance_id: '0x00000001', text: 'Bonjour' }]), instance: BigInt('0x0B00000000000001') },
  ]);
  result = await post({ file_id: FILE_ID, mod: modFile('french.package', frenchOnly) });
  assert.equal(result.status, 400, 'a package without an English table is refused');
  assert.match(result.message, /french\.package has no English string table/);

  console.log('[test-export-mod-override-route] ok');
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  }
);
