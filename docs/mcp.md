# MCP and Agent Memory

This repo uses MCP for local developer/admin workflows around the Sims 4 Translation Hub.

## Servers

- `next-devtools`: official Next.js development MCP server, used for runtime logs, route metadata, and framework diagnostics.
- `sims4-hub`: local stdio MCP server in `mcp/sims4-hub-mcp-server`. It calls the existing Next.js API over HTTP.
- `agent-memory`: optional project-specific long-term agent memory server, installed locally under
  `.agent/skills/agent-memory`. `.agent/` is git-ignored: each checkout installs it (see Agent Memory below).

The canonical config is the root `.mcp.json`. A local `.agent/mcp_config.json` may mirror the same strict JSON for clients that read the Antigravity-style path.

## Sims 4 Hub MCP Server

The commands below use `$RepoRoot` for the checkout path (for example `$RepoRoot = git rev-parse --show-toplevel`).

Install and build:

```powershell
Set-Location $RepoRoot\mcp\sims4-hub-mcp-server
npm install
npm run build
```

Run locally:

```powershell
$env:SIMS4_HUB_BASE_URL = "http://127.0.0.1:3000"
$env:SIMS4_MCP_EDITOR_ID = "sims4-hub-mcp"
$env:SIMS4_MCP_ENABLE_WRITES = "1"
$env:SIMS4_MCP_TIMEOUT_MS = "30000"
node --env-file=$RepoRoot\.env dist\index.js
```

Environment:

- `SIMS4_HUB_BASE_URL`: Next.js app URL. Defaults to `http://127.0.0.1:3000`.
- `SIMS4_MCP_EDITOR_ID`: label sent as `x-editor-id`. Defaults to `sims4-hub-mcp`. The hub records a Basic Auth write as `mcp:<label>`; it keeps only the characters `[A-Za-z0-9._@-]` of the label, at most 64.
- `SIMS4_MCP_ENABLE_WRITES`: defaults to `1` in this project's Codex configs so admin workflow tools can queue/evaluate/approve/cancel through the app API. Set it to `0` for read-only review sessions.
- `SIMS4_MCP_ENABLE_BULK_DESTRUCTIVE`: gates bulk unapprove, deletes and resets (`sims4_workspace_bulk_unapprove_strings`, `sims4_workspace_delete_suggestion`, `sims4_glossary_delete`, `sims4_dictionary_reference_reset`, `sims4_dictionary_reindex_failures_clear`, `sims4_rag_trace_prune`). Unset, it follows `SIMS4_MCP_ENABLE_WRITES`. Set it to `0` to keep the other write tools and refuse these; `1` has no effect while writes are off.
- `SIMS4_MCP_TIMEOUT_MS`: HTTP timeout for app API calls. Defaults to `30000`.
- `SIMS4_MCP_ADMIN_PASSWORD`: optional. If present, the MCP client sends Basic Auth as `admin:<password>` for protected admin API routes. If omitted, the server uses `ADMIN_PASSWORD` from the process env. The server does not read any `.env` file itself: without either name it sends no Basic Auth, and `sims4_mcp_runtime_info` shows `hasAdminAuth: false`.

Let the MCP client pass the password by starting node with `--env-file`, so the secret stays in the `.env` of the checkout and is not copied into the client config (`.mcp.json` example, absolute paths):

```json
{
  "mcpServers": {
    "sims4-hub": {
      "command": "node",
      "args": [
        "--env-file=C:\\path\\to\\sims4-translation-hub\\.env",
        "C:\\path\\to\\sims4-translation-hub\\mcp\\sims4-hub-mcp-server\\dist\\index.js"
      ],
      "env": { "SIMS4_HUB_BASE_URL": "http://127.0.0.1:3000" }
    }
  }
}
```

`node` stops with an error if the file does not exist. It loads every name in the file into the server process, not only the password; to limit that, point `--env-file` at a git-ignored file that holds only `ADMIN_PASSWORD`. Names in the client's `env` win over the file. Quote a password that contains `#`, or the rest of the line is read as a comment. Restart the MCP client after a change.

Read-only tools:

- `sims4_health_check`
- `sims4_mcp_runtime_info`
- `sims4_rag_health_check`
- `sims4_ai_runtime_diagnose`
- `sims4_ai_context_preview`
- `sims4_workspace_search_strings`
- `sims4_workspace_get_string`
- `sims4_workspace_get_queue_status`
- `sims4_dictionary_search`
- `sims4_dictionary_reference_status`
- `sims4_memory_search_semantic`
- `sims4_ops_list_jobs`
- `sims4_ops_get_job_detail`
- `sims4_project_list`
- `sims4_glossary_search`
- `sims4_glossary_get`

Write-gated tools:

- `sims4_workspace_queue_ai_suggestion`
- `sims4_workspace_queue_evaluation`
- `sims4_workspace_evaluate_single`
- `sims4_workspace_create_suggestion`
- `sims4_workspace_update_suggestion`
- `sims4_workspace_delete_suggestion`
- `sims4_workspace_approve_suggestion`
- `sims4_workspace_approve_string`
- `sims4_workspace_bulk_approve_strings`
- `sims4_workspace_bulk_unapprove_strings`
- `sims4_queue_cancel_queued`
- `sims4_ops_cancel_job`
- `sims4_ops_retry_job`
- `sims4_glossary_create`
- `sims4_glossary_update`
- `sims4_glossary_delete`
- `sims4_glossary_seed_recommended`
- `sims4_dictionary_reference_reindex`

Write tools are enabled in this repo's default Codex MCP config because this project is an admin/developer workflow. For safer read-only audits, set `SIMS4_MCP_ENABLE_WRITES=0` and restart the MCP client.

Useful workflows:

- `sims4_mcp_runtime_info`: confirm whether Codex loaded the MCP server and whether writes are enabled.
- `sims4_rag_health_check`: check Ollama, Docker dictionary worker heartbeat, dictionary vector coverage, semantic memory, glossary, and queue blockers in one report.
- `sims4_ai_runtime_diagnose`: inspect active/waiting/delayed/failed AI jobs before deciding to cancel or retry anything.
- `sims4_ops_get_job_detail`: copy the same AI Tasks detail bundle shown in the web UI, including source/options, scores, RAG context, and raw job JSON.
- `sims4_glossary_search` / `sims4_glossary_create`: maintain strict Sims 4 terminology for AI prompt context.
- `sims4_glossary_seed_recommended`: seed conservative protected Sims 4 terms once per project; existing terms are skipped rather than overwritten.
- `sims4_workspace_evaluate_single`: reproduce evaluator decisions for one option without opening the Workspace UI.
- `sims4_workspace_approve_string`: approve a currently active draft by translation ID.

## Command line and health check

`npm run hub -- <command>` reads the hub from a terminal: `health`, `stats`, `search`, `show`, `dict`, `term`, `jobs`, `queue`, and `get /api/...` for any other read-only route (`--help` lists the options, `--json` prints the whole answer). It is part of the MCP package, uses the same HTTP client and env, and sends only GET requests. Build the package once first (`npm run build` in `mcp/sims4-hub-mcp-server`).

`GET /api/health` needs no login. It answers 200 when Postgres and Redis respond within 2 seconds, else 503, and says nothing more than which of the two is down. Docker Compose uses it as the health check of `web`.

## Agent Memory

Install:

```powershell
Set-Location $RepoRoot
git clone --depth 1 https://github.com/webzler/agentMemory.git .agent\skills\agent-memory
Set-Location .agent\skills\agent-memory
npm install
npm run compile
```

Start:

```powershell
Set-Location $RepoRoot\.agent\skills\agent-memory
npm run start-server sims4-translation-hub $RepoRoot
```

Dashboard:

```powershell
npm run start-dashboard $RepoRoot
```

Dashboard URL: `http://localhost:3333`.

Memory taxonomy:

- `architecture`: stable service boundaries, schema ownership, queue flow.
- `decision`: choices such as Normalize First/Encode Later, safe auto-approve rules, write-gated MCP tools.
- `bug`: root causes and verified fixes for workspace crashes, AI queue stuck states, ingest failures.
- `runbook`: commands for Docker, build, worker startup, MCP smoke checks.
- `prompt`: durable AI evaluator/generator prompt policy and Sims 4 terminology rules.

Do not store secrets, full database dumps, raw upload files, or large generated logs in agent memory.

## Smoke Checks

Validate config:

```powershell
Get-Content $RepoRoot\.mcp.json -Raw | ConvertFrom-Json | Out-Null
```

Run MCP Inspector from the repo root:

```powershell
npx @modelcontextprotocol/inspector -- node --env-file=$RepoRoot\.env $RepoRoot\mcp\sims4-hub-mcp-server\dist\index.js
```

Minimum tool checks:

- `sims4_health_check`
- `sims4_mcp_runtime_info`
- `sims4_rag_health_check`
- `sims4_ai_runtime_diagnose` with `limit: 5`
- `sims4_workspace_search_strings` with `limit: 5`
- `sims4_workspace_get_queue_status`
- `sims4_dictionary_search` with a query of at least 3 characters
- `sims4_dictionary_reference_status`
- `sims4_memory_search_semantic` with `pageSize: 5`
- `sims4_ops_list_jobs` with `limit: 10`
- `sims4_ops_get_job_detail` with a known job ID from `sims4_ops_list_jobs`
- `sims4_glossary_search` with `pageSize: 5`

Safety check:

- Temporarily set `SIMS4_MCP_ENABLE_WRITES=0`, restart the MCP client, then run any write-gated tool.
- Expected result: a `WRITES_DISABLED` error with no app-side mutation.

## References

- MCP spec: https://modelcontextprotocol.io/specification/2025-06-18
- MCP tools spec: https://modelcontextprotocol.io/specification/2025-06-18/server/tools
- TypeScript SDK: https://github.com/modelcontextprotocol/typescript-sdk
- Local Next.js MCP guide: `node_modules/next/dist/docs/01-app/02-guides/mcp.md`
