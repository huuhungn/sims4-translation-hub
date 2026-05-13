import { db } from '../../db';
import { translations, glossary } from '../../db/schema';
import { eq, and, ilike, notIlike, ne, sql } from 'drizzle-orm';
import dotenv from 'dotenv';

// Load environment variables for DB connection
dotenv.config();
dotenv.config({ path: '.env.local', override: true });

async function main() {
  console.log('=== Glossary QA Check ===');
  console.log('Scanning database for glossary rule violations...');

  // 1. Get all locked glossary terms
  const lockedTerms = await db
    .select({
      id: glossary.id,
      englishTerm: glossary.englishTerm,
      vietnameseTerm: glossary.vietnameseTerm,
    })
    .from(glossary)
    .where(eq(glossary.isLocked, true));

  console.log(`Found ${lockedTerms.length} locked glossary terms.`);

  if (lockedTerms.length === 0) {
    console.log('No locked glossary terms found. Exiting.');
    process.exit(0);
  }

  let totalViolations = 0;

  // 2. Check each term
  for (const term of lockedTerms) {
    if (!term.englishTerm || !term.vietnameseTerm) continue;

    // Use SQL wildcards for case-insensitive LIKE search
    const enSearch = `%${term.englishTerm}%`;
    const viSearch = `%${term.vietnameseTerm}%`;

    // Find translations that:
    // - Contain the English term
    // - DO NOT contain the required Vietnamese term
    // - Are NOT already marked as needs_review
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
          ilike(translations.englishText, enSearch),
          notIlike(translations.vietnameseText, viSearch),
          ne(translations.status, 'needs_review')
        )
      );

    if (violations.length > 0) {
      console.log(`\n⚠️ Rule Violation: "${term.englishTerm}" -> "${term.vietnameseTerm}"`);
      console.log(`  Found ${violations.length} affected translations.`);

      // Format the warning message
      const warningMessage = `[QA Alert] Lỗi Glossary: Bắt buộc phải dịch "${term.englishTerm}" thành "${term.vietnameseTerm}".`;

      // Update the violated rows
      for (const v of violations) {
        // Append the reason so we don't lose old AI evaluation reasons
        const newReason = sql`COALESCE(${translations.evaluationReason}, '') || '\n\n' || ${warningMessage}`;

        await db
          .update(translations)
          .set({
            status: 'needs_review',
            evaluationReason: newReason,
            updatedAt: new Date(),
          })
          .where(eq(translations.id, v.id));
      }

      totalViolations += violations.length;
      console.log(`  -> Changed status to 'needs_review' for ${violations.length} rows.`);
    }
  }

  console.log('\n=== QA Check Complete ===');
  console.log(`Total rule violations detected and flagged: ${totalViolations}`);
  process.exit(0);
}

main().catch((err) => {
  console.error('Fatal Error during QA Check:', err);
  process.exit(1);
});
