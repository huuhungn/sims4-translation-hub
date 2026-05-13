import 'dotenv/config';
import { db } from '../../db';
import { gameKnowledgeBase } from '../../db/schema';
import { count } from 'drizzle-orm';

async function verify() {
  const [result] = await db.select({ c: count() }).from(gameKnowledgeBase);
  console.log('game_knowledge_base count:', result.c);
  process.exit(0);
}

verify().catch((e) => { console.error(e); process.exit(1); });
