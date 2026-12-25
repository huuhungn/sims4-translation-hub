// Import this first: `lib/env` reads process.env once, at import. The runner sets SKIP_ENV_VALIDATION=1, which leaves
// thresholds and concurrency undefined; here the schema is parsed, and the keys the evaluation worker reads are pinned
// so a developer's shell cannot change the recorded outcome. The runner's dead service URLs stay in place.
export const REPLAY_MODEL = 'replay-eval:test';

delete process.env.SKIP_ENV_VALIDATION;
Object.assign(process.env, {
  ADMIN_PASSWORD: 'replay-test-not-a-secret', // required by the schema; the runner unsets the real one
  AI_CHAT_PROVIDER_ORDER: 'ollama',
  OLLAMA_CHAT_MODEL: REPLAY_MODEL,
  EVALUATION_CHAT_MODEL: REPLAY_MODEL,
  TRANSLATION_DRAFT_MODEL: REPLAY_MODEL,
  OLLAMA_EMBED_MODEL: 'replay-embed:test',
  OLLAMA_UNLOAD_EMBED_BEFORE_CHAT: '0',
  AI_CONFIDENCE_THRESHOLD: '7',
  AUTO_APPROVE_MIN_SCORE_PERCENT: '95',
  EVALUATION_CONCURRENCY: '1',
  EVALUATION_QUALITY_CONCURRENCY: '0',
  EVALUATION_DEEP_CONCURRENCY: '0',
  EVALUATION_DEFAULT_MODE: 'quality',
  EVALUATION_QUALITY_MAX_LLM_OPTIONS: '2',
  EVALUATION_LONG_ROW_MIN_LENGTH: '700',
  EVALUATION_LONG_SOURCE_AUTO_APPROVE_REVIEW_MIN_LENGTH: '700',
});
