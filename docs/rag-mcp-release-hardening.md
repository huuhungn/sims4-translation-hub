# RAG/MCP Release Hardening Runbook

Use this after deploying the RAG observability and MCP hardening changes.

## Deploy Steps

1. Pull the release branch and confirm environment:
   - `OLLAMA_EMBED_MODEL=qwen3-embedding:8b`
   - `RAG_SOURCE_TIMEOUT_MS=8000`
   - `RAG_TRACE_RETENTION_DAYS=14`
2. Run database migrations:
   - `npm run db:migrate`
3. Build the app and MCP server:
   - `npm --prefix mcp/sims4-hub-mcp-server run build`
   - `npm run build`
4. Restart web, worker, and MCP host processes.
5. Seed and persist a bounded RAG quality run:
   - `npx tsx scripts/evaluate-rag-quality.ts --limit=50 --persist`
6. Verify health:
   - `GET /api/ai/rag-health`
   - `GET /api/ai/rag-quality?limit=50`
   - MCP `sims4_rag_health_check`
   - MCP `sims4_rag_quality_report`

## Operations Notes

- Dictionary and cross-locale evidence is reference-only. Auto-approve requires approved memory or evaluated candidate evidence plus current score gates.
- Retrieval source failures are warning-only. If glossary, approved memory, exact references, or dictionary retrieval times out, Generate/Evaluate should continue with remaining evidence.
- MCP write tools remain blocked unless `SIMS4_MCP_ENABLE_WRITES=1`.
- Prune old RAG traces with MCP `sims4_rag_trace_prune` or `POST /api/ai/rag-traces/prune` when writes are enabled.
