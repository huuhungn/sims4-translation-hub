import assert from 'node:assert/strict';

// Rerank must embed each distinct text once while it is cached, request only the missing texts,
// and score exactly as it would with every text embedded fresh.
process.env.SKIP_ENV_VALIDATION = '';
process.env.DATABASE_URL ||= 'postgres://test:test@127.0.0.1:1/test';
process.env.ADMIN_PASSWORD ||= 'test';
process.env.ADMIN_SESSION_SECRET ||= 'test-only-session-secret-0123456789';
process.env.OLLAMA_RERANK_MODEL = 'test-rerank';
process.env.OLLAMA_BASE_URL = 'http://ollama.test';
process.env.OLLAMA_FALLBACK_BASE_URLS = 'http://ollama.test';
process.env.OLLAMA_DOCKER_FALLBACK_BASE_URLS = 'http://ollama.test';

// Deterministic fake vectors, built from values that float32 holds exactly, so a cached
// Float32Array scores the same as a fresh number[].
function vectorFor(text: string): number[] {
  const codes = [...text].map((char) => char.charCodeAt(0));
  return Array.from({ length: 8 }, (_, index) => ((codes[index % codes.length] ?? 1) % 17) / 16 + index / 8);
}

const embedRequests: string[][] = [];
let modelDigest = 'digest-a';
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (url.endsWith('/api/tags')) {
    return Response.json({ models: [{ name: 'test-rerank', digest: modelDigest }] });
  }
  assert.match(url, /\/api\/embed$/, `unexpected request ${url}`);
  const texts = JSON.parse(String(init?.body)).input as string[];
  embedRequests.push(texts);
  return Response.json({ embeddings: texts.map(vectorFor) });
}) as typeof fetch;

function cosine(left: number[], right: number[]): number {
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) {
    dot += left[index] * right[index];
    leftNorm += left[index] ** 2;
    rightNorm += right[index] ** 2;
  }
  // Same mapping as the service: cosine in [-1, 1] scaled to [0, 1].
  return (dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm)) + 1) / 2;
}

async function main() {
  const ollama = await import('../services/ollama.service');

  const first = await ollama.rerankWithCrossEncoder({ query: 'Hot Sauce', passages: ['Tuong Ot', 'Sauce Pan'] });
  assert.equal(first.fallbackReason, null);
  assert.deepEqual(embedRequests, [['Hot Sauce', 'Tuong Ot', 'Sauce Pan']]);
  const expected = ['Tuong Ot', 'Sauce Pan'].map((passage) => cosine(vectorFor('Hot Sauce'), vectorFor(passage)));
  first.scores.forEach((score, index) => assert.ok(Math.abs(score - expected[index]) < 1e-12, `score ${index}`));

  // Same texts again: served from cache with no request.
  const second = await ollama.rerankWithCrossEncoder({ query: 'Hot Sauce', passages: ['Tuong Ot', 'Sauce Pan'] });
  assert.deepEqual(second.scores, first.scores);
  assert.equal(embedRequests.length, 1);

  // Partly cached: only the new passage is requested, and scores keep passage order.
  const third = await ollama.rerankWithCrossEncoder({ query: 'Hot Sauce', passages: ['Sauce Pan', 'Hot Tub'] });
  assert.deepEqual(embedRequests[1], ['Hot Tub']);
  assert.equal(third.scores[0], first.scores[1]);
  assert.ok(Math.abs(third.scores[1] - cosine(vectorFor('Hot Sauce'), vectorFor('Hot Tub'))) < 1e-12);

  assert.deepEqual(ollama.getRerankVectorCacheStats(), { cachedTexts: 5, embeddedTexts: 4, ollamaCalls: 2 });

  // Unicode forms: NFD input hits the vector cached for the NFC text.
  const nfc = 'Ti\u1EBFng Vi\u1EC7t';
  const nfd = nfc.normalize('NFD');
  assert.notEqual(nfd, nfc);
  await ollama.rerankWithCrossEncoder({ query: 'Hot Sauce', passages: [nfc] });
  const requestsAfterNfc = embedRequests.length;
  await ollama.rerankWithCrossEncoder({ query: 'Hot Sauce', passages: [nfd] });
  assert.equal(embedRequests.length, requestsAfterNfc, 'NFD text must reuse the NFC vector');

  // Re-pulled model (new digest, seen once the model check expires): cached vectors of the old
  // weights are not reused, even though their own 30-minute TTL has not run out.
  modelDigest = 'digest-b';
  const realNow = Date.now;
  Date.now = () => realNow() + 6 * 60 * 1000;
  await ollama.rerankWithCrossEncoder({ query: 'Hot Sauce', passages: ['Tuong Ot', 'Sauce Pan'] });
  Date.now = realNow;
  assert.deepEqual(embedRequests.at(-1), ['Hot Sauce', 'Tuong Ot', 'Sauce Pan']);

  console.log('rerank vector cache: ok');
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
