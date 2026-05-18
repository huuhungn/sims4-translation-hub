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

This does not queue anything.

```powershell
npm run ops:evaluation-regression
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

The script reads `ADMIN_PASSWORD` from `.env` and uses Basic auth for API calls.

## Pass Criteria

- Row `23881` option `SUG-437228` must stay capped/blocked and must not be recommended.
- Deterministic hard blockers still override `forceApprove`.
- Safe Vietnamese candidates may approve when only soft RAG degradation is present.
- The output should include `approvalSummary`, per-row approval results, and `sourceCircuitSummary`.
