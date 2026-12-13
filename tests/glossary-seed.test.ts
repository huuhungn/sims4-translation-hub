import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The service validates the environment on import; this test never touches the database.
process.env.SKIP_ENV_VALIDATION ??= '1';
process.env.DATABASE_URL ??= 'postgres://test:test@127.0.0.1:5432/test';

async function main() {
  const { recommendedSimsGlossarySeed } = await import('../services/glossary.service');

  // The seed takes its Vietnamese spellings from data/translation-standards.json. The fixture pins every row: order,
  // spellings, notes, locks and match rules. A seed term missing from the standards makes this call throw.
  const expected = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'glossary-seed-expected.json'), 'utf8'));
  assert.deepEqual(JSON.parse(JSON.stringify(recommendedSimsGlossarySeed())), expected);

  console.log('glossary seed tests passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
