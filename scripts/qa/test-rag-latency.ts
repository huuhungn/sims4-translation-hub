import { embedTextWithOllama } from '../../services/context.service';
import { searchGameKnowledge } from '../../services/game-knowledge.service';
import { performance } from 'perf_hooks';

async function runLatencyTest() {
  console.log('\n=======================================');
  console.log('🚀 RAG LATENCY & ACCURACY TEST 🚀');
  console.log('=======================================\n');

  const testQueries = [
    'What is wrong with you? That is not very neighborly!',
    'Simoleons',
    'Go for a jog around the neighborhood',
  ];

  for (let i = 0; i < testQueries.length; i++) {
    const query = testQueries[i];
    console.log(`\n▶ Test ${i + 1}: Searching for "${query}"...`);

    // 1. Measure Embedding Time (Ollama Network Latency)
    const startEmbed = performance.now();
    const queryEmbedding = await embedTextWithOllama(query);
    const endEmbed = performance.now();

    // 2. Measure Database Exact Search Time (PostgreSQL pgvector)
    const startDb = performance.now();
    const results = await searchGameKnowledge({
      queryEmbedding,
      limit: 3,
      packBoost: 'BASE_GAME', // Giả lập ưu tiên base game
    });
    const endDb = performance.now();

    // 3. Output results
    console.log(`⏱️  Embedding Time (Ollama): ${(endEmbed - startEmbed).toFixed(2)} ms`);
    console.log(`⏱️  DB Search Time (pgvector Exact Search): ${(endDb - startDb).toFixed(2)} ms`);
    console.log(`🎯 Top 3 Results:`);

    if (results.length === 0) {
      console.log('  ❌ No results found. (Database might be empty?)');
    } else {
      results.forEach((r, idx) => {
        console.log(`  [${idx + 1}] Distance: ${r.distance.toFixed(4)} | Pack: ${r.pack || 'N/A'}`);
        console.log(`      Title: ${r.title}`);
        console.log(`      Summary: ${r.summary.substring(0, 80)}...`);
      });
    }
  }

  console.log('\n=======================================');
  console.log('✅ LATENCY TEST COMPLETE');
  console.log('=======================================\n');
  process.exit(0);
}

runLatencyTest().catch((error) => {
  console.error('❌ Test failed with error:', error);
  process.exit(1);
});
