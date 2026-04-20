import { db } from './index';
import { sql } from 'drizzle-orm';

async function initExtension() {
  console.log('⏳ Initializing PostgreSQL extensions...');
  try {
    // Explicitly create the vector extension required by pgvector and LangChain
    await db.execute(sql`CREATE EXTENSION IF NOT EXISTS vector;`);
    console.log('✅ "vector" extension initialized successfully.');
  } catch (error) {
    console.error('❌ Failed to initialize extension:', error);
    process.exit(1);
  }
  process.exit(0);
}

initExtension();
