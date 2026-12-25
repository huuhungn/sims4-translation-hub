import assert from 'node:assert/strict';

// A query embedding that is already stored for the exact text must be reused without calling Ollama,
// and anything unusable from the store must fall back to Ollama rather than fail or return bad data.
process.env.SKIP_ENV_VALIDATION = '';
process.env.DATABASE_URL ||= 'postgres://test:test@127.0.0.1:1/test';
process.env.ADMIN_PASSWORD ||= 'test';
process.env.ADMIN_SESSION_SECRET ||= 'test-only-session-secret-0123456789';
process.env.OLLAMA_EMBED_MODEL = 'test-embed';
process.env.OLLAMA_BASE_URL = 'http://ollama.test';
process.env.OLLAMA_FALLBACK_BASE_URLS = 'http://ollama.test';
process.env.OLLAMA_DOCKER_FALLBACK_BASE_URLS = 'http://ollama.test';

const DIMENSIONS = 4096;
const storedVector = Array.from({ length: DIMENSIONS }, (_, index) => index / DIMENSIONS);
const ollamaVector = Array.from({ length: DIMENSIONS }, () => 0.5);

let ollamaCalls = 0;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  assert.match(url, /\/api\/embed$/, `unexpected request ${url}`);
  ollamaCalls += 1;
  return new Response(JSON.stringify({ embeddings: [ollamaVector] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}) as typeof fetch;

async function main() {
  const context = await import('../services/context.service');
  const originalWarn = console.warn;
  console.warn = () => undefined;

  assert.equal(context.isReusableStoredEmbedding(storedVector), true);
  assert.equal(context.isReusableStoredEmbedding(storedVector.slice(0, 512)), false, 'wrong dimension');
  assert.equal(context.isReusableStoredEmbedding([...storedVector.slice(1), Number.NaN]), false, 'non-finite value');
  assert.equal(context.isReusableStoredEmbedding(null), false);

  // Stored hit: no Ollama call.
  let lookups = 0;
  const hit = await context.embedTextWithOllama('stored text', undefined, {
    storedVector: async () => {
      lookups += 1;
      return storedVector;
    },
  });
  assert.deepEqual(hit, storedVector);
  assert.equal(ollamaCalls, 0);

  // Second call for the same text is served from memory, without another lookup.
  await context.embedTextWithOllama('stored text', undefined, { storedVector: async () => storedVector });
  assert.equal(lookups, 1);
  assert.equal(ollamaCalls, 0);

  // Missing, malformed or failing lookups fall back to Ollama.
  assert.deepEqual(await context.embedTextWithOllama('missing', undefined, { storedVector: async () => null }), ollamaVector);
  assert.deepEqual(
    await context.embedTextWithOllama('short vector', undefined, { storedVector: async () => storedVector.slice(0, 10) }),
    ollamaVector
  );
  assert.deepEqual(
    await context.embedTextWithOllama('lookup error', undefined, {
      storedVector: async () => {
        throw new Error('db down');
      },
    }),
    ollamaVector
  );
  assert.equal(ollamaCalls, 3);

  assert.deepEqual(context.getEmbeddingSourceStats(), {
    memoryHits: 1,
    storedHits: 1,
    storedLookupErrors: 1,
    ollamaCalls: 3,
  });

  console.warn = originalWarn;
  console.log('stored embedding reuse: ok');
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
