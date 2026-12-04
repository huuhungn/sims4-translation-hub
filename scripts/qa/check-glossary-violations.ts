import { db } from '../../db';
import { glossary, translations } from '../../db/schema';
import { and, eq, ilike, ne, notIlike, sql } from 'drizzle-orm';
import dotenv from 'dotenv';

dotenv.config();
dotenv.config({ path: '.env.local', override: true });

async function main() {
  const applyChanges = process.argv.includes('--apply');
  console.log('=== Glossary QA Check ===');
  console.log(`Scanning database for glossary rule violations (${applyChanges ? 'apply mode' : 'dry-run mode'}).`);

  const lockedTerms = await db
    .select({
      id: glossary.id,
      englishTerm: glossary.englishTerm,
      vietnameseTerm: glossary.vietnameseTerm,
    })
    .from(glossary)
    .where(and(eq(glossary.isLocked, true), eq(glossary.status, 'accepted')));

  console.log(`Found ${lockedTerms.length} locked glossary terms.`);

  if (lockedTerms.length === 0) {
    console.log('No locked glossary terms found. Exiting.');
    process.exit(0);
  }

  let totalViolations = 0;

  for (const term of lockedTerms) {
    if (!term.englishTerm || !term.vietnameseTerm) continue;

    const violations = await db
      .select({
        id: translations.id,
        englishText: translations.englishText,
        vietnameseText: translations.vietnameseText,
        status: translations.status,
      })
      .from(translations)
      .where(
        and(
          ilike(translations.englishText, `%${term.englishTerm}%`),
          notIlike(translations.vietnameseText, `%${term.vietnameseTerm}%`),
          ne(translations.status, 'needs_review')
        )
      );

    if (violations.length === 0) continue;

    totalViolations += violations.length;
    console.log(`\nRule violation: "${term.englishTerm}" -> "${term.vietnameseTerm}"`);
    console.log(`  Found ${violations.length} affected translations.`);

    if (!applyChanges) {
      console.log('  -> Dry run only. Re-run with --apply to mark rows needs_review.');
      continue;
    }

    const warningMessage = `[QA Alert] Glossary rule violation: "${term.englishTerm}" must use "${term.vietnameseTerm}".`;
    for (const violation of violations) {
      const newReason = sql`COALESCE(${translations.evaluationReason}, '') || '\n\n' || ${warningMessage}`;
      await db
        .update(translations)
        .set({
          status: 'needs_review',
          evaluationReason: newReason,
          updatedAt: new Date(),
        })
        .where(eq(translations.id, violation.id));
    }

    console.log(`  -> Changed status to 'needs_review' for ${violations.length} rows.`);
  }

  console.log('\n=== QA Check Complete ===');
  console.log(`Total rule violations detected${applyChanges ? ' and flagged' : ''}: ${totalViolations}`);
  process.exit(0);
}

main().catch((err) => {
  console.error('Fatal Error during QA Check:', err);
  process.exit(1);
});
