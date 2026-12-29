<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

## Context

Always refer to the historical context when answering：.cobridge/AI_CONTEXT.md

## Graph context

This project has local graph context in `.codegraph/`, `graphify-out/`, and `.understand-anything/`.

Rules:
- Prefer CodeGraph first when `.codegraph/` exists for symbol lookup, callers/callees, impact analysis, affected tests, and task-focused code context
- Use `graphify-out/GRAPH_REPORT.md` for repo-wide relationship/community structure, god nodes, and cross-domain dependency navigation
- Use `.understand-anything/knowledge-graph.json` plus `.understand-anything/meta.json` for high-level layers, tours, components, and onboarding context
- Do not read or query all three graph systems by default; pick the smallest graph source that fits the question, then cross-check only when the answer depends on multiple layers
- If `graphify-out/wiki/index.md` exists, navigate it instead of reading raw files
- After modifying code files in this session, run `python scripts/ops/refresh-graphify-code.py` to keep the graph current
- After substantial code changes, run `codegraph sync` to refresh the CodeGraph index before relying on CodeGraph answers

## Database backups

- Back up the database only with `scripts/ops/backup-db.ps1` (see `docs/ops/db-backup-restore.md`). Never write plain `pg_dump` or `.sql` dumps into `D:\dev-cold`: they bypass verification and rotation (`-Keep`, `-KeepTotal`, `-KeepSlimTotal`) and fill the disk.
