import assert from 'node:assert/strict';

// Ollama turns thinking on by default for thinking models; the hub must send think:false unless a caller opts in.
process.env.SKIP_ENV_VALIDATION = '1';
process.env.OLLAMA_BASE_URL = 'http://ollama.test';
process.env.OLLAMA_CHAT_MODEL = 'think-test-model';
process.env.OLLAMA_FALLBACK_BASE_URLS = '';
process.env.OLLAMA_TIMEOUT_MS = '10000';

async function main() {
  const bodies: Array<Record<string, unknown>> = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.endsWith('/api/tags')) return Response.json({ models: [{ name: 'think-test-model' }] });
    if (url.endsWith('/api/chat')) {
      bodies.push(JSON.parse(String(init?.body)));
      return Response.json({ message: { role: 'assistant', content: 'ok' }, done: true });
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;

  const { getChatModel, invokeOllamaChatText } = await import('../services/ollama.service');
  assert.equal(await invokeOllamaChatText({ prompt: 'hi' }), 'ok');
  assert.equal(bodies.at(-1)?.think, false, 'think defaults to false');
  await invokeOllamaChatText({ prompt: 'hi', think: true });
  assert.equal(bodies.at(-1)?.think, true, 'an explicit opt-in is kept');
  assert.equal((await getChatModel()).think, false, 'the LangChain chat model defaults to think:false');
  assert.equal((await getChatModel({ think: true })).think, true, 'and keeps an explicit opt-in');
  console.log('ollama think default tests passed');
}

main().catch((error) => { console.error(error); process.exit(1); });
