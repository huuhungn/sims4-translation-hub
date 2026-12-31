# Sims 4 Translation Hub (HITL)

A monolithic Next.js application that orchestrates AI translation, evaluation, and Human-in-the-Loop (HITL) review for The Sims 4 localization.

## Features

- **Vector Data Ingestion:** Generates and stores semantic embeddings using `qwen3-embedding:8b`.
- **AI Evaluation & Fallback:** Evaluates Vietnamese translation candidates and generates RAG-aware drafts with `gemma4:e4b` by default. `translategemma:12b` can be used as an opt-in draft model for A/B review.
- **Background Jobs:** Utilizes BullMQ for concurrent background processing.
- **HITL Dashboard:** A Next.js App Router-based UI for reviewing AI translations and fine-tuning prompts. `Ctrl+K` opens quick search for pages, strings and glossary terms.
- **API, MCP and command line:** The same HTTP API serves the web UI, a local MCP server and a read-only terminal command; see [docs/mcp.md](docs/mcp.md).


## Local Setup

### 1. Prerequisites

- Docker and Docker Compose
- Node.js 24 (`engines` in `package.json`)
- Ollama installed locally with the required models:

  ```bash
  ollama pull gemma4:e4b
  ollama pull qwen3-embedding:8b
  # Optional draft-model experiment:
  # ollama pull translategemma:12b
  ```


### 2. Environment Setup
Create a `.env` file in the root directory based on `.env.example`:

```env
# Database
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/sims4_translation_hub
DB_POOL_SIZE=10

# Redis (for BullMQ queue). Required; Redis runs with --requirepass, and REDIS_URL carries the same password.
REDIS_PASSWORD=
REDIS_URL=redis://:<REDIS_PASSWORD>@localhost:6379

# Ollama LLM Service
OLLAMA_BASE_URL=http://host.docker.internal:11434
OLLAMA_CHAT_MODEL=gemma4:e4b
# Leave blank to use OLLAMA_CHAT_MODEL for evaluation.
EVALUATION_CHAT_MODEL=
# Leave blank to keep AI Translate on the RAG-aware Gemma path.
# Set to translategemma:12b only for explicit draft-model experiments.
TRANSLATION_DRAFT_MODEL=
TRANSLATION_DRAFT_PROFILE=auto
OLLAMA_EMBED_MODEL=qwen3-embedding:8b
OLLAMA_EMBED_KEEP_ALIVE=30m
OLLAMA_TIMEOUT_MS=120000
DICTIONARY_REFERENCE_EMBED_TIMEOUT_MS=30000
DICTIONARY_REFERENCE_JOB_LOCK_DURATION_MS=180000
DICTIONARY_REFERENCE_STALLED_INTERVAL_MS=60000

# AI Evaluation Settings
AI_CONFIDENCE_THRESHOLD=7
EVALUATION_BATCH_SIZE=10
EVALUATION_CONCURRENCY=2
WORKER_CONCURRENCY=5

# App
NODE_ENV=development
ADMIN_PASSWORD=
# Signs the session cookie; at least 32 characters.
ADMIN_SESSION_SECRET=

# Infrastructure (Optional)
CLOUDFLARE_TUNNEL_TOKEN=your_cloudflare_tunnel_token
```

### 3. Database Initialization

`ADMIN_PASSWORD` and `ADMIN_SESSION_SECRET` must be set in `.env`; Docker Compose refuses to start `web` and `worker`
without them. `.env.example` has a command that generates the secret.

On a fresh install, initialize extensions, apply migrations and seed prompts once. `init-db` sits behind the `setup`
profile, so `docker compose up` never runs it (and never migrates) by side effect:

```bash
docker compose --profile setup run --rm init-db
```

Without Docker, `npm run db:setup` does the same against `DATABASE_URL`.


### 4. Running the Application

Spin up the entire stack (Next.js web, Background Worker, Postgres, Redis) using Docker Compose:

```bash
docker compose up -d
```

Published ports bind to `127.0.0.1` only (web 3000, Postgres 5433, Redis `REDIS_HOST_PORT`, default 6379). The
Cloudflare tunnel is opt-in: `docker compose --profile tunnel up -d tunnel`.


### 5. Useful Commands

- **Generate Migration:** `npm run db:generate`
- **Apply Migrations:** `npm run db:migrate`
- **Setup DB:** `npm run db:setup`
- **View Web Logs:** `docker logs -f sims4-web`
- **View Worker Logs:** `docker logs -f sims4-worker`
- **Check Health:** `curl http://127.0.0.1:3000/api/health` (no login; 503 when the database or Redis does not answer)
- **Read the Hub from a Terminal:** `npm run hub -- --help` (build the MCP package once first, see [docs/mcp.md](docs/mcp.md))
- **Run the Tests:** `npm test` (no database), `npm run test:db` (disposable test database)
- **Back Up the Database:** `scripts/ops/backup-db.ps1`, see [docs/ops/db-backup-restore.md](docs/ops/db-backup-restore.md)


## Dictionary Ingestion (Manual STBL Flow)

Automated Lot51 web scraping has been retired. The dictionary now uses manual JSON uploads exported from game `.package` / `.stbl` data.

```bash
POST /api/ingest/source
GET /api/dictionary/search
```

Use `/upload` in the web UI for TS4 Extractor source imports, then use `/dictionary` for searchable, paginated explorer access with copy actions.

A search text needs at least 3 characters. A shorter one reads nothing from the database and returns an empty result with `minQueryLength`.
