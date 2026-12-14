import fs from 'fs';
import path from 'path';
import { parse } from 'csv-parse/sync';
import dotenv from 'dotenv';

// Load environment variables
dotenv.config();
dotenv.config({ path: '.env.local', override: true });

async function main() {
  const { db } = await import('../../db');
  const { glossary, projects } = await import('../../db/schema');
  const { eq } = await import('drizzle-orm');

  console.log('=== Glossary Ingestion ===');

  // Find the vanilla project
  const vanillaProjects = await db.select().from(projects).where(eq(projects.kind, 'vanilla')).limit(1);
  if (vanillaProjects.length === 0) {
    console.error('No vanilla project found. Please ensure the project exists.');
    return;
  }
  const projectId = vanillaProjects[0].id;
  console.log(`Target project ID: ${projectId} (${vanillaProjects[0].name})`);

  // Read the CSV
  const csvPath = path.join(__dirname, 'glossary_candidates_final.csv');
  const fileContent = fs.readFileSync(csvPath, 'utf-8');

  const records = parse(fileContent, {
    columns: true,
    skip_empty_lines: true,
  }) as Array<Record<string, string>>;

  console.log(`Found ${records.length} terms in CSV.`);

  let insertedCount = 0;

  for (const record of records) {
    const term = record.term.trim();
    if (!term) continue;

    const category = record.category || 'unknown';
    const rulesContext = `Auto-imported as ${category}. Source: ${record.source || 'wiki'}`;

    try {
      await db.insert(glossary).values({
        projectId,
        englishTerm: term,
        vietnameseTerm: term, // Proper nouns remain the same
        rulesContext,
        isLocked: true,
        createdBy: 'system'
      }).onConflictDoNothing({ target: [glossary.projectId, glossary.englishTerm] });
      insertedCount++;
      if (insertedCount % 50 === 0) {
        console.log(`Processed ${insertedCount} terms...`);
      }
    } catch (e: unknown) {
      const err = e as Error;
      console.error(`Error inserting term ${term}: ${err.message}`);
    }
  }

  console.log('=== Done ===');
  console.log(`Total processed: ${insertedCount}`);

  process.exit(0);
}

main().catch(console.error);
