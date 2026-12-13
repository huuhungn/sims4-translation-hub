import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TRANSLATION_STANDARDS } from '../lib/translation-standards';

// The service validates the environment on import; this test never touches the database.
process.env.SKIP_ENV_VALIDATION ??= '1';
process.env.DATABASE_URL ??= 'postgres://test:test@127.0.0.1:5432/test';

async function main() {
  const { RECOMMENDED_SIMS_GLOSSARY_SEED } = await import('../services/glossary.service');

  // The seed now takes its Vietnamese spellings from data/translation-standards.json. It must stay exactly what it was
  // when the spellings were written in the service: same rows, order, spellings, notes, locks and match rules.
  const before = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'glossary-seed-before-standards.json'), 'utf8'));
  assert.deepEqual(JSON.parse(JSON.stringify(RECOMMENDED_SIMS_GLOSSARY_SEED)), before);

  // Every seed spelling is the standard one, kept-English names included.
  const byEn = new Map(TRANSLATION_STANDARDS.terms.map((term) => [term.en, term]));
  for (const entry of RECOMMENDED_SIMS_GLOSSARY_SEED) {
    const term = byEn.get(entry.englishTerm) ?? TRANSLATION_STANDARDS.terms.find((item) => item.sourceVariants?.includes(entry.englishTerm));
    assert.equal(entry.vietnameseTerm, term?.vi, entry.englishTerm);
  }
  assert.equal(byEn.get('Willow Creek')?.category, 'world_name');
  assert.equal(RECOMMENDED_SIMS_GLOSSARY_SEED.find((entry) => entry.englishTerm === 'Willow Creek')?.vietnameseTerm, 'Willow Creek');
  assert.equal(RECOMMENDED_SIMS_GLOSSARY_SEED.find((entry) => entry.englishTerm === 'Sugar Skulls')?.vietnameseTerm, 'Đầu Lâu Đường');

  console.log('glossary seed tests passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
