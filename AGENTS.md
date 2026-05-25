<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

## Context

Always refer to the historical context when answering：.cobridge/AI_CONTEXT.md

## Graph context

This project has local graph context in `graphify-out/` and `.understand-anything/`.

Rules:
- Before answering architecture or codebase questions, read `graphify-out/GRAPH_REPORT.md` for god nodes/community structure and `.understand-anything/knowledge-graph.json` for layers/components/relationships
- If `graphify-out/wiki/index.md` exists, navigate it instead of reading raw files
- After modifying code files in this session, run `python scripts/ops/refresh-graphify-code.py` to keep the graph current
