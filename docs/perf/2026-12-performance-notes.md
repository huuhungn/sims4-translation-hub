# Performance notes, December 2026

Measured numbers for the worker and RAG changes merged in December 2026, plus the semantic memory backfill of
round R11. Every RAG number comes from the read-only benchmark `scripts/qa/bench-rag-retrieval.ts`
(`retrieveRagEvidence` with `persistTrace: false`, no database writes):

```powershell
npx tsx --env-file=.env scripts/qa/bench-rag-retrieval.ts --limit=100 --seed=bench2 --out=result.json [--compare=previous.json]
```

The same seed gives the same 100 strings, so runs can be compared. Latency depends on what else uses the GPU:
compare runs taken under the same conditions, not numbers from different days.

## Reuse stored embeddings for RAG query vectors (#68)

Retrieval used to embed the source string again for approved memory and dictionary lookups, although the same text
was usually stored already. Local hub database (167,228 translations), `qwen3-embedding:8b` on an RTX 2060 6 GB,
100 strings (`--seed=bench2`), embedding model kept loaded:

| | before (run 1) | before (run 2) | after (run 1) | after (run 2) |
|---|---|---|---|---|
| total | 255.6 s | 200.6 s | 188.1 s | 195.2 s |
| mean per string | 2,556 ms | 2,006 ms | 1,881 ms | 1,952 ms |
| p95 | 7,962 ms | 6,267 ms | 5,132 ms | 6,171 ms |
| Ollama embed calls | 109 | 106 | 76 | 77 |

- Ollama embed calls drop by about 28%; latency only a little, because rerank still embedded every passage.
- With the embedding model unloaded before each string (the worker's `OLLAMA_UNLOAD_EMBED_BEFORE_CHAT=1`): embed
  calls 113 to 95.
- Stored vectors match fresh ones (cosine 0.9986 to 0.9999 on 30 rows).
- At the time only 38,037 of 167,228 translations had approved memory, which capped the hit rate. R11 filled the gap
  (below).

## Interactive AI calls first on the local Ollama slots (#69)

All local chat calls share one slot and all embedding/rerank calls share another. Waiters were served first come, so
a single-string AI suggestion waited behind every queued bulk call. An interactive lane now goes ahead of queued
background waiters (running calls are not preempted; limits unchanged).

`npm run test:local-ai-priority`, one slot, 40 ms per call, an interactive call queued behind 5 background calls:

| | wait before the interactive call starts |
|---|---|
| first come (before) | 261 ms (5 queued calls plus the running one) |
| interactive lane (after) | 31 ms (only the call already running) |

In production the wait drops from (queued background calls x chat latency) to at most one call in progress. No
end-to-end measurement under real load was taken.

## Rerank vector cache (#71)

The cross-encoder rerank embedded the query and every candidate passage on each call, although passages repeat from
string to string. An in-process cache keyed by model tag, model digest and the NFC text now skips passages already
embedded (30 min TTL, at most 2,000 vectors).

Same benchmark, 100 strings (`--seed=bench2`), RTX 2060 6 GB, against `main` with #68:

| | main | with cache |
|---|---|---|
| model kept loaded: total | 200.6 s | 170.2 s (-15%) |
| model kept loaded: mean per string | 2,006 ms | 1,702 ms |
| model kept loaded: p95 | 6,267 ms | 5,712 ms |
| model unloaded before each string: total | 562.5 s | 471.0 s (-16%) |
| model unloaded before each string: mean per string | 5,309 ms | 4,425 ms |

Selected evidence differed for 1 of 100 strings; two runs of `main` already differ on 3 of 100.

## R11: semantic memory backfill (2026-12-14)

Before R11 only 38,037 of 167,228 approved translations had a `semantic_translation_memory` row, so approved memory
evidence was missing for most strings and its query vectors could rarely come from storage (#68).

How it was filled: only the existing path, no new write code. The worker ran with `PROCESS_QUEUES=semantic` and
drained the semantic-index jobs already queued (about 81,000 from earlier rounds); then
`POST /api/semantic-memory/backfill-approved` (500 rows per call) queued the remaining approved rows whenever the
queue was nearly empty. The state lives in Postgres and Redis, so a stopped run resumes by starting the worker and
calling the route again. Embeddings came from `qwen3-embedding:8b` (same digest) on the local GPU plus a second
worker on another GPU through an SSH tunnel; about 2,300 rows per minute with both, 250 with the local GPU alone.
Translation text did not change: every approved row (167,228) had the same text, status and version before and
after.

Result: 167,225 of 167,228 approved rows have semantic memory. The 3 left are long license texts (5,200 to 9,500
characters): their insert fails with `index row size 3616 exceeds btree version 4 maximum 2704 for index
"idx_semantic_translation_memory_english_text"`. A btree on the full text cannot hold rows over about 2.7 kB; indexing
a hash of the text (or `left(english_text, n)`) would lift the limit.

Side effect to know: `syncSemanticMemoryForTranslation` also refreshes the row's source snapshot
(`source_text_at_last_review`, `source_content_hash_at_last_edit`). For 7 approved rows whose game source had changed
since review, that would have hidden the export's "source changed after review" warning; their old snapshot values
were written back after the run.

Benchmark, 100 strings (`--seed=bench2`), embedding model kept loaded, a 10-string warm-up run first, same machine
(RTX 2060 6 GB). The "before" run used `main` at 355b6d4 and the "after" run 778785a; in between only the glossary
seed and term matching changed (#75, #78), which can touch glossary evidence but not retrieval, embedding or memory:

| | before backfill | after backfill |
|---|---|---|
| total | 661.1 s | 102.9 s |
| mean per string | 6,611 ms | 1,029 ms |
| p50 | 1,119 ms | 173 ms |
| p95 | 38,508 ms | 3,522 ms |
| Ollama embed calls | 101 | 40 |
| strings that made an embed call | 52 | 36 |
| strings with a timed-out source | 6 | 0 |
| strings with approved memory evidence | 42 | 61 |
| approved memory evidence items | 105 | 177 |

- Fewer embed calls: the approved memory query now finds the string's own stored vector (#68) for most strings.
- Part of the latency gap is GPU load, not the backfill: 4.7 GB (before) and 5.8 GB (after) of the 6 GB GPU were
  already in use when each run started, and the "before" run had 6 strings whose embedding call timed out after 6 s. Read the before/after
  latency as an upper bound of the gain; the embed call count and the evidence counts do not depend on load.
- Selected evidence changed for 62 of 100 strings, as expected: approved memory now competes for the top slots.
