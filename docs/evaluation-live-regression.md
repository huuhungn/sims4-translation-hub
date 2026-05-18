# Live Evaluation Regression Runbook

Use this when evaluator, RAG retrieval, or auto-approve guard logic changes. It queues the known five-row regression set from the MCP live test:

`23881, 23879, 46780, 46762, 23895`

## Safe Docker Rebuild

This keeps the current Postgres and Redis volumes.

```powershell
docker compose build init-db web worker
docker compose up -d redis db
docker compose run --rm init-db
docker compose up -d --force-recreate web worker
docker compose ps
```

Do not use `docker compose down -v` for this regression.

## Dry Report

This does not queue anything. The default `core` profile is the five-row MCP regression set.

```powershell
npm run ops:evaluation-regression
npm run ops:evaluation-regression -- --profile broad --limit 20
```

## Queue And Poll

This queues Evaluate + Approve with `autoApprove=true` and `forceApprove=true`, then waits for completion and prints per-row results.

```powershell
npm run ops:evaluation-regression -- --queue --poll
```

Useful flags:

```powershell
npm run ops:evaluation-regression -- --queue --poll --base-url http://localhost:3000 --timeout-ms 900000 --interval-ms 5000
npm run ops:evaluation-regression -- --queue --poll --ids 23881,23879,46780,46762,23895
```

## Broad Evaluate-Only Profile

Use this before expanding auto-approve coverage. It selects current DB rows across moderate DLC descriptions, multiline/tag-heavy strings, placeholders, legal/help text, and glossary-heavy strings. It excludes very large license/copyright boilerplate, defaults to `--chunk-size 2`, caps source length at 1500 characters, and evaluates only by default.

```powershell
npm run ops:evaluation-regression -- --profile broad --limit 10 --queue --poll --timeout-ms 900000 --interval-ms 5000
```

Only use this when intentionally testing broad approval behavior:

```powershell
npm run ops:evaluation-regression -- --profile broad --limit 10 --approve --queue --poll --timeout-ms 900000 --interval-ms 5000
```

Useful broad controls:

```powershell
npm run ops:evaluation-regression -- --profile broad --limit 10 --chunk-size 1 --max-source-length 1200 --row-timeout-ms 90000 --queue --poll
```

## Stress Profile

Use this only to benchmark long/legal/license rows. It is evaluate-only by design and refuses approval mode even if `--approve` is passed.

```powershell
npm run ops:evaluation-regression -- --profile stress --limit 5 --queue --poll --timeout-ms 900000 --interval-ms 5000
```

The script reads `ADMIN_PASSWORD` from `.env` and uses Basic auth for API calls.

## AI Tasks Workspace Navigation Check

Use this after changing AI Tasks or Workspace focus behavior. It is a live browser/MCP check, not a required CI test.

1. Open `/ai-tasks` and find a multi-row evaluation chunk.
2. Click `Open row...`; the menu should open and show row links.
3. Click outside the menu; it should close.
4. Open it again, press `Escape`; it should close.
5. Open it again and choose a row link such as `#23881`.
6. Workspace should navigate to the focused row, show the `Opened ... from AI Tasks.` notice, and must not show `Workspace strings request timed out`.

## Pass Criteria

- Row `23881` option `SUG-437228` must stay capped/blocked and must not be recommended.
- Deterministic hard blockers still override `forceApprove`.
- Safe Vietnamese candidates may approve when only soft RAG degradation is present.
- The output should include `approvalSummary`, per-row approval results, and `sourceCircuitSummary`.
