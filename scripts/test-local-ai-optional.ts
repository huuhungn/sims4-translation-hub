import assert from 'node:assert/strict';

// Local models are opt-in: with no model names configured, model calls must fail fast with a clear
// message instead of calling Ollama with an empty or stale model name.
process.env.SKIP_ENV_VALIDATION = '';
process.env.DATABASE_URL ||= 'postgres://test:test@127.0.0.1:1/test';
process.env.ADMIN_PASSWORD ||= 'test';
for (const key of ['OLLAMA_CHAT_MODEL', 'EVALUATION_CHAT_MODEL', 'TRANSLATION_DRAFT_MODEL', 'OLLAMA_RERANK_MODEL', 'OLLAMA_EMBED_MODEL']) {
  delete process.env[key];
}
// Unreachable host: if a guard is missing, the call fails with a network error and the message check fails.
process.env.OLLAMA_BASE_URL = 'http://127.0.0.1:1';
process.env.OLLAMA_FALLBACK_BASE_URLS = 'http://127.0.0.1:1';

async function main() {
  const { env } = await import('../lib/env');
  for (const key of ['OLLAMA_CHAT_MODEL', 'EVALUATION_CHAT_MODEL', 'TRANSLATION_DRAFT_MODEL', 'OLLAMA_RERANK_MODEL', 'OLLAMA_EMBED_MODEL'] as const) {
    assert.equal(env[key], '', `${key} must default to empty`);
  }

  const { OllamaError } = await import('../lib/errors');
  const ollama = await import('../services/ollama.service');
  const context = await import('../services/context.service');
  const expected = (error: unknown) =>
    error instanceof OllamaError && error.message === ollama.LOCAL_MODEL_NOT_CONFIGURED_MESSAGE;

  await assert.rejects(ollama.verifyModelExists(''), expected);
  await assert.rejects(ollama.verifyModelExists('   '), expected);
  await assert.rejects(ollama.getChatModel(), expected);
  await assert.rejects(ollama.rerankWithCrossEncoder({ query: 'q', passages: ['p'] }), expected);
  await assert.rejects(ollama.invokeOllamaChatText({ prompt: 'hi' }), expected);
  await assert.rejects(ollama.getRerankModel(), expected);
  await assert.rejects(context.embedTextWithOllama('hi'), expected);
  await assert.rejects(context.embedBatchWithOllama(['hi']), expected);

  console.log('local AI optional: ok');
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
