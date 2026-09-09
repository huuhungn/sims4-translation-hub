# Reranker Service Design

## Goal

Provide a true cross-encoder rerank path for RAG evidence without routing
`BAAI/bge-reranker-v2-m3` through Ollama `/api/embed`.

The current Ollama path is kept as a stable vector fallback:

- `OLLAMA_EMBED_MODEL=qwen3-embedding:8b`
- `OLLAMA_RERANK_MODEL=qwen3-embedding:8b`

## Service Shape

Run a small Python FastAPI service next to `web` and `worker`.

Recommended runtime:

- `FlagEmbedding`
- `BAAI/bge-reranker-v2-m3`
- CPU by default on the current RTX 2060 6 GB host
- Optional CUDA only after measuring VRAM contention with Ollama

Endpoint:

```http
POST /rerank
content-type: application/json
```

Request:

```json
{
  "query": "(From Hot Tub Romance)",
  "texts": [
    "(Từ Lãng Mạn Trong Bồn Tắm Nước Nóng)",
    "(Từ Bồn Tắm Nước Nóng)",
    "(Từ Hot Tub Romance)"
  ],
  "normalize": true,
  "topK": 6
}
```

Response:

```json
{
  "model": "BAAI/bge-reranker-v2-m3",
  "scores": [0.91, 0.62, 0.12],
  "latencyMs": 184,
  "normalized": true
}
```

Health:

```http
GET /health
```

Response:

```json
{
  "ok": true,
  "model": "BAAI/bge-reranker-v2-m3",
  "device": "cpu",
  "loaded": true
}
```

## Node Integration

Add env:

```env
RERANK_SERVICE_URL=http://reranker:8000
RERANK_SERVICE_TIMEOUT_MS=6000
RERANK_SERVICE_MODEL=BAAI/bge-reranker-v2-m3
```

`services/ollama.service.ts` should prefer this order:

1. If `RERANK_SERVICE_URL` is set, call `POST /rerank`.
2. If the service succeeds and returns exactly one finite score per passage, use those scores.
3. If the service times out, returns malformed data, or health is down, record an operational warning and fall back to the current vector rerank path.
4. If vector rerank also fails, fall back to deterministic lexical rerank.

Do not let `/rerank` failure block evaluation jobs. It is an optional quality
source and must stay behind the existing circuit breaker.

## Docker Sketch

```yaml
reranker:
  build:
    context: ./services/reranker
  environment:
    RERANK_MODEL: BAAI/bge-reranker-v2-m3
    RERANK_DEVICE: cpu
    RERANK_NORMALIZE: "true"
  ports:
    - "18000:8000"
  healthcheck:
    test: ["CMD", "python", "-c", "import urllib.request; urllib.request.urlopen('http://localhost:8000/health', timeout=2)"]
    interval: 30s
    timeout: 5s
    retries: 3
```

Worker/web env:

```yaml
RERANK_SERVICE_URL: ${RERANK_SERVICE_URL:-}
RERANK_SERVICE_TIMEOUT_MS: ${RERANK_SERVICE_TIMEOUT_MS:-6000}
```

## Why Not Ollama qllama/bge-reranker-v2-m3

Local smoke on Ollama 0.30.6 showed
`qllama/bge-reranker-v2-m3:f16` crashes the runner on both single and batch
`/api/embed` calls with:

```text
GGML_ASSERT(n_outputs_max <= cparams.n_outputs_max) failed
```

Also, BGE rerankers are cross-encoders: they score `(query, passage)` pairs.
Using `/api/embed` plus cosine similarity is a vector fallback, not the intended
reranker architecture.

## Acceptance Criteria

- `/health` loads the model once and returns `ok: true`.
- `/rerank` returns finite scores for 1 to 12 passages.
- Node integration falls back to `qwen3-embedding:8b` when `/rerank` is down.
- RAG traces distinguish `cross_encoder_service`, `vector_rerank`, and
  `lexical_fallback`.
- A 10-row benchmark shows no reranker process crashes and no increase in queue
  failures.
