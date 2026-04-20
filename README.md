# Sims 4 Translation Hub (HITL)

A monolithic Next.js application that orchestrates AI translation, evaluation, and Human-in-the-Loop (HITL) review for The Sims 4 localization.

## Features
- **Vector Data Ingestion:** Generates and stores semantic embeddings using `bge-m3`.
- **AI Evaluation & Fallback:** Evaluates Vietnamese translation candidates or translates missing text using `gemma4:latest`.
- **Background Jobs:** Utilizes BullMQ for concurrent background processing.
- **HITL Dashboard:** A Next.js App Router-based UI for reviewing AI translations and fine-tuning prompts.

## Local Setup

### 1. Prerequisites
- Docker and Docker Compose
- Node.js 20+
- Ollama installed locally with the required models:
  ```bash
  ollama pull gemma4:latest
  ollama pull bge-m3:latest
  ```

### 2. Environment Setup
Create a `.env` file in the root directory based on `.env.example`:

```env
# Database
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/sims4_translation_hub
DB_POOL_SIZE=10

# Redis (for BullMQ queue)
REDIS_URL=redis://localhost:6379

# Ollama LLM Service
OLLAMA_BASE_URL=http://host.docker.internal:11434
OLLAMA_CHAT_MODEL=gemma4:latest
OLLAMA_EMBED_MODEL=bge-m3:latest
OLLAMA_TIMEOUT_MS=120000

# AI Evaluation Settings
AI_CONFIDENCE_THRESHOLD=7
EVALUATION_BATCH_SIZE=10
EVALUATION_CONCURRENCY=2
WORKER_CONCURRENCY=5

# App
NODE_ENV=development
ADMIN_PASSWORD=your_secure_password_here

# Infrastructure (Optional)
CLOUDFLARE_TUNNEL_TOKEN=your_cloudflare_tunnel_token
```

### 3. Database Initialization
Before running the app, ensure the database schema is pushed. Run the following command inside the web container (or locally if Postgres is running):
```bash
npm run db:push
```
*Note: Make sure to create the `vector` extension if it's a fresh database: `CREATE EXTENSION IF NOT EXISTS vector;`*

### 4. Running the Application
Spin up the entire stack (Next.js web, Background Worker, Postgres, Redis) using Docker Compose:
```bash
docker-compose up -d
```

### 5. Useful Commands
- **Push Schema:** `npm run db:push`
- **Setup DB (if custom script exists):** `npm run db:setup`
- **View Web Logs:** `docker logs -f sims4-web`
- **View Worker Logs:** `docker logs -f sims4-worker`
