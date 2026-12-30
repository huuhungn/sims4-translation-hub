#!/usr/bin/env node

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { Sims4HubClient, Sims4HubHttpError, type ApiEnvelope } from './http-client.js';

type ToolResult = {
  content: Array<{ type: 'text'; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

const client = new Sims4HubClient();
const serverName = 'sims4-hub-mcp-server';
const serverVersion = '0.8.0';
const readOnlyToolNames = [
  'sims4_health_check',
  'sims4_mcp_runtime_info',
  'sims4_rag_health_check',
  'sims4_rag_quality_report',
  'sims4_ai_runtime_diagnose',
  'sims4_ai_context_preview',
  'sims4_workspace_search_strings',
  'sims4_workspace_get_string',
  'sims4_workspace_get_queue_status',
  'sims4_dictionary_search',
  'sims4_dictionary_reference_status',
  'sims4_dictionary_reindex_runs',
  'sims4_dictionary_reindex_failures',
  'sims4_memory_search_semantic',
  'sims4_ops_list_jobs',
  'sims4_ops_get_job_detail',
  'sims4_project_list',
  'sims4_glossary_search',
  'sims4_glossary_get',
] as const;
const writeToolNames = [
  'sims4_workspace_queue_ai_suggestion',
  'sims4_workspace_queue_evaluation',
  'sims4_workspace_evaluate_single',
  'sims4_workspace_create_suggestion',
  'sims4_workspace_update_suggestion',
  'sims4_workspace_delete_suggestion',
  'sims4_workspace_approve_suggestion',
  'sims4_workspace_approve_string',
  'sims4_workspace_bulk_approve_strings',
  'sims4_workspace_bulk_unapprove_strings',
  'sims4_queue_cancel_queued',
  'sims4_ops_cancel_job',
  'sims4_ops_retry_job',
  'sims4_glossary_create',
  'sims4_glossary_update',
  'sims4_glossary_delete',
  'sims4_glossary_seed_recommended',
  'sims4_dictionary_reference_reindex',
  'sims4_dictionary_reindex_run_stop',
  'sims4_dictionary_reindex_run_resume',
  'sims4_dictionary_reindex_failures_clear',
  'sims4_dictionary_reindex_failures_retry',
  'sims4_dictionary_reference_reset',
  'sims4_semantic_memory_backfill_approved',
  'sims4_rag_quality_run',
  'sims4_rag_trace_prune',
] as const;
const server = new McpServer({
  name: serverName,
  version: serverVersion,
});

const workspaceStatusSchema = z.enum([
  'pending',
  'ai_translated',
  'human_edited',
  'approved',
  'rejected',
  'needs_review',
  'not_translated',
  'draft',
  'ai_suggested',
]);

const opsJobStatusSchema = z.enum(['waiting', 'active', 'delayed', 'completed', 'failed', 'paused']);
const opsJobKindSchema = z.enum([
  'evaluation',
  'batch_translate',
  'single_ai_generation',
  'semantic_index',
  'dictionary_reference_index',
]);
const projectKindSchema = z.enum(['vanilla', 'mod']);
const sourceScopeKindSchema = z.enum(['pack', 'mod_file']);
const suggestionSourceSchema = z.enum(['human', 'ai', 'tm']);
const optionKeySchema = z.string().regex(/^(suggestion|history):\d+$/);
const apiEnvelopeOutputSchema = {
  success: z.boolean().optional(),
  data: z.unknown().optional(),
  error: z.object({
    code: z.string().optional(),
    message: z.string().optional(),
    details: z.unknown().optional(),
  }).optional(),
};
const dictionaryFailureFilterInputSchema = {
  sourceIds: z.array(z.string().trim().min(1)).min(1).max(200).optional(),
  runId: z.string().trim().min(1).optional(),
  locale: z.string().trim().min(1).optional(),
  pack: z.string().trim().min(1).optional(),
  errorCode: z.string().trim().min(1).optional(),
  retryable: z.boolean().optional(),
  limit: z.number().int().min(1).max(500).optional(),
};
const dictionaryResetScopeSchema = z.enum(['selected', 'run', 'pack', 'locale', 'model', 'all']);

function okResult(summary: string, payload: unknown): ToolResult {
  return {
    content: [{ type: 'text', text: summary }],
    structuredContent: toStructuredContent(payload),
  };
}

function errorResult(message: string, payload?: unknown): ToolResult {
  return {
    isError: true,
    content: [{ type: 'text', text: message }],
    structuredContent: toStructuredContent({
      success: false,
      error: {
        code: 'MCP_TOOL_ERROR',
        message,
        details: payload,
      },
    }),
  };
}

function disabledWriteResult(toolName: string): ToolResult {
  return errorResult(
    `${toolName} is disabled because SIMS4_MCP_ENABLE_WRITES is not set to 1.`,
    { code: 'WRITES_DISABLED', toolName }
  );
}

function writesEnabled(): boolean {
  return process.env.SIMS4_MCP_ENABLE_WRITES === '1';
}

function bulkDestructiveEnabled(): boolean {
  return (process.env.SIMS4_MCP_ENABLE_BULK_DESTRUCTIVE ?? process.env.SIMS4_MCP_ENABLE_WRITES) === '1';
}

function toStructuredContent(payload: unknown): Record<string, unknown> {
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    return payload as Record<string, unknown>;
  }

  return { data: payload };
}

async function runApiTool(summary: string, request: () => Promise<ApiEnvelope>): Promise<ToolResult> {
  try {
    const payload = await request();
    return okResult(summary, payload);
  } catch (error) {
    if (error instanceof Sims4HubHttpError) {
      return errorResult(error.message, { status: error.status, payload: error.payload });
    }

    return errorResult(error instanceof Error ? error.message : 'Unknown MCP tool error.', error);
  }
}

async function runWriteApiTool(
  toolName: string,
  summary: string,
  request: () => Promise<ApiEnvelope>
): Promise<ToolResult> {
  if (!writesEnabled()) return disabledWriteResult(toolName);
  return runApiTool(summary, request);
}

// Bulk unapprove, deletes and resets: they need the writes flag and the bulk-destructive flag.
async function runBulkDestructiveApiTool(
  toolName: string,
  summary: string,
  request: () => Promise<ApiEnvelope>
): Promise<ToolResult> {
  if (writesEnabled() && !bulkDestructiveEnabled()) {
    return errorResult(
      `${toolName} is disabled because SIMS4_MCP_ENABLE_BULK_DESTRUCTIVE is set but not to 1.`,
      { code: 'BULK_DESTRUCTIVE_DISABLED', toolName }
    );
  }
  return runWriteApiTool(toolName, summary, request);
}

server.registerTool(
  'sims4_health_check',
  {
    title: 'Sims 4 Hub Health Check',
    description: 'Checks whether the Sims 4 Translation Hub API is reachable and returns basic dictionary, queue, and project status.',
    inputSchema: {},
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async () => {
    const checks = await Promise.allSettled([
      client.get('/api/dictionary/stats'),
      client.get('/api/workspace/queue-status'),
      client.get('/api/projects'),
    ]);

    const result = {
      success: checks.every((check) => check.status === 'fulfilled'),
      baseUrl: process.env.SIMS4_HUB_BASE_URL ?? 'http://127.0.0.1:3000',
      checks: {
        dictionaryStats: settle(checks[0]),
        queueStatus: settle(checks[1]),
        projects: settle(checks[2]),
      },
    };

    return result.success
      ? okResult('Sims 4 Translation Hub API is reachable.', result)
      : errorResult('Sims 4 Translation Hub health check failed.', result);
  }
);

server.registerTool(
  'sims4_mcp_runtime_info',
  {
    title: 'Sims 4 MCP Runtime Info',
    description: 'Reports MCP server runtime configuration, enabled write mode, configured API URL, auth presence, and available tool names without calling mutating app APIs.',
    inputSchema: {},
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async () => {
    const runtime = {
      success: true,
      server: {
        name: serverName,
        version: serverVersion,
      },
      client: client.runtimeInfo(),
      writes: {
        enabled: writesEnabled(),
        env: process.env.SIMS4_MCP_ENABLE_WRITES ?? null,
      },
      tools: {
        readOnly: [...readOnlyToolNames],
        writeGated: [...writeToolNames],
      },
      restartRequiredAfterConfigChange: true,
    };

    return okResult(
      `Sims 4 MCP is configured with writes ${writesEnabled() ? 'enabled' : 'disabled'}.`,
      runtime
    );
  }
);

server.registerTool(
  'sims4_rag_health_check',
  {
    title: 'Sims 4 RAG Health Check',
    description: 'Returns one consolidated report for Ollama, dictionary vector coverage, sanitizer version/stale counts, semantic memory, glossary, and queue health.',
    inputSchema: {},
    outputSchema: apiEnvelopeOutputSchema,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async () =>
    runApiTool('Sims 4 RAG health report fetched.', () =>
      client.get('/api/ai/rag-health')
    )
);

server.registerTool(
  'sims4_rag_quality_report',
  {
    title: 'Sims 4 RAG Quality Report',
    description: 'Runs a read-only bounded retrieval quality report over saved RAG evaluation cases without writing traces or seeding new cases.',
    inputSchema: {
      limit: z.number().int().min(1).max(200).optional(),
    },
    outputSchema: apiEnvelopeOutputSchema,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (input) =>
    runApiTool('Sims 4 RAG quality report fetched.', () =>
      client.get('/api/ai/rag-quality', { limit: input.limit })
    )
);

server.registerTool(
  'sims4_rag_quality_run',
  {
    title: 'Run Sims 4 RAG Quality Evaluation',
    description: 'Runs bounded RAG quality evaluation and can persist retrieval traces. Requires SIMS4_MCP_ENABLE_WRITES=1.',
    inputSchema: {
      limit: z.number().int().min(1).max(200).optional(),
      persist: z.boolean().optional().default(true),
    },
    outputSchema: apiEnvelopeOutputSchema,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) =>
    runWriteApiTool('sims4_rag_quality_run', 'Sims 4 RAG quality evaluation completed.', () =>
      client.post('/api/ai/rag-quality', {
        limit: input.limit,
        persist: input.persist,
      })
    )
);

server.registerTool(
  'sims4_rag_trace_prune',
  {
    title: 'Prune Sims 4 RAG Retrieval Traces',
    description: 'Deletes old RAG retrieval traces by retention window. Requires SIMS4_MCP_ENABLE_WRITES=1.',
    inputSchema: {
      olderThanDays: z.number().int().min(1).max(365).optional(),
    },
    outputSchema: apiEnvelopeOutputSchema,
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) =>
    runBulkDestructiveApiTool('sims4_rag_trace_prune', 'Sims 4 RAG retrieval traces pruned.', () =>
      client.post('/api/ai/rag-traces/prune', {
        olderThanDays: input.olderThanDays,
      })
    )
);

server.registerTool(
  'sims4_ai_runtime_diagnose',
  {
    title: 'Diagnose AI Runtime',
    description: 'Collects queue status and representative active/waiting/delayed/failed jobs to diagnose whether AI workers are running, queued, or stuck.',
    inputSchema: {
      limit: z.number().int().min(1).max(50).optional().default(10),
      includeCompleted: z.boolean().optional().default(false),
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (input) => {
    const completed = input.includeCompleted
      ? [client.get('/api/ops/jobs', { status: 'completed', limit: input.limit })]
      : [];
    const checks = await Promise.allSettled([
      client.get('/api/workspace/queue-status'),
      client.get('/api/ops/jobs', { status: 'active', limit: input.limit }),
      client.get('/api/ops/jobs', { status: 'waiting', limit: input.limit }),
      client.get('/api/ops/jobs', { status: 'delayed', limit: input.limit }),
      client.get('/api/ops/jobs', { status: 'failed', limit: input.limit }),
      ...completed,
    ]);

    const result = {
      success: checks.every((check) => check.status === 'fulfilled'),
      writesEnabled: writesEnabled(),
      limit: input.limit,
      queueStatus: settle(checks[0]),
      jobs: {
        active: settle(checks[1]),
        waiting: settle(checks[2]),
        delayed: settle(checks[3]),
        failed: settle(checks[4]),
        ...(input.includeCompleted ? { completed: settle(checks[5]) } : {}),
      },
      interpretation: {
        activeJobsAreNotCancelledByStopQueued: true,
        longRunningJobsShouldBeInvestigatedButNotAutoFailed: true,
        expectedWorkerCommand: 'node --import tsx run-worker.ts (Docker) or npm run worker (local)',
      },
    };

    return result.success
      ? okResult('AI runtime diagnostics collected.', result)
      : errorResult('AI runtime diagnostics collected with one or more API failures.', result);
  }
);

server.registerTool(
  'sims4_ai_context_preview',
  {
    title: 'Preview AI Context Pack',
    description: 'Builds the full RAG context pack for one workspace translation before Generate/Evaluate.',
    inputSchema: {
      translationId: z.number().int().positive().optional(),
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (input) =>
    runApiTool('AI context pack preview fetched.', () =>
      client.get('/api/ai/context-preview', {
        translationId: input.translationId,
      })
    )
);

server.registerTool(
  'sims4_workspace_search_strings',
  {
    title: 'Search Workspace Strings',
    description: 'Searches workspace strings with the same filters used by the Workspace page.',
    inputSchema: {
      q: z.string().trim().max(300).optional(),
      status: workspaceStatusSchema.optional(),
      projectId: z.string().uuid().optional(),
      fileId: z.string().uuid().optional(),
      packs: z.array(z.string().trim().min(1)).max(100).optional(),
      page: z.number().int().min(1).optional(),
      limit: z.number().int().min(1).max(1000).optional(),
      cursor: z.string().trim().min(1).optional(),
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (input) =>
    runApiTool('Workspace strings fetched.', () =>
      client.get('/api/workspace/strings', {
        search: input.q,
        status: input.status,
        projectId: input.projectId,
        fileId: input.fileId,
        packs: input.packs,
        page: input.page,
        limit: input.limit,
        cursor: input.cursor,
      })
    )
);

server.registerTool(
  'sims4_workspace_get_string',
  {
    title: 'Get Workspace String',
    description: 'Gets a workspace row, optionally with current suggestions and semantic/glossary context.',
    inputSchema: {
      id: z.string().trim().min(1),
      projectId: z.string().uuid().optional(),
      fileId: z.string().uuid().optional(),
      includeOptions: z.boolean().optional().default(true),
      includeSemanticContext: z.boolean().optional().default(true),
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (input) =>
    runApiTool('Workspace string fetched.', async () => {
      const query = { projectId: input.projectId, fileId: input.fileId };
      const id = encodeURIComponent(input.id);
      const detail = await client.get(`/api/workspace/strings/${id}`, query);
      const [options, semanticContext] = await Promise.all([
        input.includeOptions ? client.get(`/api/workspace/strings/${id}/suggestions`) : Promise.resolve(undefined),
        input.includeSemanticContext
          ? client.get(`/api/workspace/strings/${id}/semantic-context`, query)
          : Promise.resolve(undefined),
      ]);

      return {
        success: true,
        data: {
          detail,
          options,
          semanticContext,
        },
      };
    })
);

server.registerTool(
  'sims4_workspace_get_queue_status',
  {
    title: 'Get Workspace Queue Status',
    description: 'Reads live AI queue/task state for the Workspace, including active, queued, completed, failed, and long-running diagnostics.',
    inputSchema: {
      translationIds: z.array(z.number().int().positive()).max(250).optional(),
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (input) =>
    runApiTool('Workspace queue status fetched.', () =>
      client.get('/api/workspace/queue-status', {
        translationIds: input.translationIds,
      })
    )
);

server.registerTool(
  'sims4_dictionary_search',
  {
    title: 'Search Dictionary',
    description: 'Searches imported dictionary/source strings by text, locale, pack, and pagination. With a search text, total and totalPages stop at 10,000 matches (totalCapped); page on with nextCursor while hasMore is true. A text query (q) needs at least 3 characters after trimming: 1-2 characters are not searched and return no items with data.minQueryLength.',
    inputSchema: {
      q: z.string().trim().max(300).optional(),
      locales: z.array(z.string().trim().min(1)).max(50).optional(),
      packs: z.array(z.string().trim().min(1)).max(100).optional(),
      page: z.number().int().min(1).optional(),
      limit: z.number().int().min(1).max(1000).optional(),
      cursor: z.string().trim().min(1).optional(),
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (input) =>
    runApiTool('Dictionary search completed.', () =>
      client.get('/api/dictionary/search', {
        q: input.q,
        locales: input.locales,
        packs: input.packs,
        page: input.page,
        limit: input.limit,
        cursor: input.cursor,
      })
    )
);

server.registerTool(
  'sims4_dictionary_reference_status',
  {
    title: 'Dictionary Reference Index Status',
    description: 'Reports dictionary reference embedding coverage, current sanitizer version, stale vectors, and per-locale/pack breakdown for RAG context.',
    inputSchema: {},
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async () =>
    runApiTool('Dictionary reference index status fetched.', () =>
      client.get('/api/dictionary/reference-reindex')
    )
);

server.registerTool(
  'sims4_dictionary_reindex_runs',
  {
    title: 'List Dictionary Reindex Runs',
    description: 'Returns durable dictionary vector reindex run status, latest/current/resumable runs, and recent run history.',
    inputSchema: {},
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async () =>
    runApiTool('Dictionary reference reindex runs fetched.', () =>
      client.get('/api/dictionary/reference-reindex')
    )
);

server.registerTool(
  'sims4_dictionary_reindex_failures',
  {
    title: 'List Dictionary Reindex Failures',
    description: 'Returns dictionary vector reindex failure counts and recent quarantined/retryable source samples.',
    inputSchema: dictionaryFailureFilterInputSchema,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (input) =>
    runApiTool('Dictionary reference reindex failures fetched.', () =>
      client.get('/api/dictionary/reference-reindex/failures', {
        sourceIds: input.sourceIds,
        runId: input.runId,
        locale: input.locale,
        pack: input.pack,
        errorCode: input.errorCode,
        retryable: input.retryable,
        limit: input.limit,
      })
    )
);

server.registerTool(
  'sims4_dictionary_reindex_run_stop',
  {
    title: 'Stop Dictionary Reindex Run',
    description: 'Requests a durable dictionary reindex run stop by runId. Requires SIMS4_MCP_ENABLE_WRITES=1.',
    inputSchema: {
      runId: z.string().trim().min(1),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (input) =>
    runWriteApiTool('sims4_dictionary_reindex_run_stop', 'Dictionary reindex run stop requested.', () =>
      client.post(`/api/dictionary/reference-reindex/runs/${encodeURIComponent(input.runId)}/stop`)
    )
);

server.registerTool(
  'sims4_dictionary_reindex_run_resume',
  {
    title: 'Resume Dictionary Reindex Run',
    description: 'Resumes a durable dictionary reindex run by runId after app preflight passes. Requires SIMS4_MCP_ENABLE_WRITES=1.',
    inputSchema: {
      runId: z.string().trim().min(1),
      limit: z.number().int().min(1).max(500).optional(),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) =>
    runWriteApiTool('sims4_dictionary_reindex_run_resume', 'Dictionary reindex run resume queued.', () =>
      client.post(`/api/dictionary/reference-reindex/runs/${encodeURIComponent(input.runId)}/resume`, {
        limit: input.limit,
      })
    )
);

server.registerTool(
  'sims4_dictionary_reindex_failures_clear',
  {
    title: 'Clear Dictionary Reindex Failures',
    description: 'Clears tracked dictionary reindex failures/quarantine rows for a selected scope. Requires SIMS4_MCP_ENABLE_WRITES=1.',
    inputSchema: dictionaryFailureFilterInputSchema,
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (input) =>
    runBulkDestructiveApiTool('sims4_dictionary_reindex_failures_clear', 'Dictionary reindex failures cleared.', () =>
      client.post('/api/dictionary/reference-reindex/failures/clear', {
        sourceIds: input.sourceIds,
        runId: input.runId,
        locale: input.locale,
        pack: input.pack,
        errorCode: input.errorCode,
        retryable: input.retryable,
      })
    )
);

server.registerTool(
  'sims4_dictionary_reindex_failures_retry',
  {
    title: 'Retry Dictionary Reindex Failures',
    description: 'Clears selected dictionary reindex failures and queues source sync jobs for retry. Requires SIMS4_MCP_ENABLE_WRITES=1.',
    inputSchema: dictionaryFailureFilterInputSchema,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) =>
    runWriteApiTool('sims4_dictionary_reindex_failures_retry', 'Dictionary failure retry jobs queued.', () =>
      client.post('/api/dictionary/reference-reindex/failures/retry', {
        sourceIds: input.sourceIds,
        runId: input.runId,
        locale: input.locale,
        pack: input.pack,
        errorCode: input.errorCode,
        retryable: input.retryable,
        limit: input.limit,
      })
    )
);

server.registerTool(
  'sims4_memory_search_semantic',
  {
    title: 'Search Semantic Translation Memory',
    description: 'Searches high-confidence approved translation memory records used as AI context.',
    inputSchema: {
      q: z.string().trim().optional(),
      projectKind: projectKindSchema.optional(),
      projectId: z.string().uuid().optional(),
      sourceScopeKind: sourceScopeKindSchema.optional(),
      sourceScopeKey: z.string().trim().optional(),
      page: z.number().int().min(1).optional(),
      pageSize: z.number().int().min(1).max(200).optional(),
      sort: z.enum(['updatedAt', 'englishText', 'vietnameseText']).optional(),
      direction: z.enum(['asc', 'desc']).optional(),
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (input) =>
    runApiTool('Semantic translation memory fetched.', () =>
      client.get('/api/memory', {
        q: input.q,
        projectKind: input.projectKind,
        projectId: input.projectId,
        sourceScopeKind: input.sourceScopeKind,
        sourceScopeKey: input.sourceScopeKey,
        page: input.page,
        pageSize: input.pageSize,
        sort: input.sort,
        direction: input.direction,
      })
    )
);

server.registerTool(
  'sims4_ops_list_jobs',
  {
    title: 'List AI/Ops Jobs',
    description: 'Lists worker queue jobs from the existing Ops API.',
    inputSchema: {
      status: opsJobStatusSchema.optional(),
      kind: opsJobKindSchema.optional(),
      limit: z.number().int().min(1).max(200).optional(),
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (input) =>
    runApiTool('Ops jobs fetched.', () =>
      client.get('/api/ops/jobs', {
        status: input.status,
        kind: input.kind,
        limit: input.limit,
      })
  )
);

server.registerTool(
  'sims4_ops_get_job_detail',
  {
    title: 'Get AI/Ops Job Detail',
    description: 'Gets a copyable detailed AI job debug bundle, including evaluation scores, source/options, RAG context, and raw BullMQ payload/progress/return value.',
    inputSchema: {
      jobId: z.string().trim().min(1),
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (input) =>
    runApiTool('Ops job detail fetched.', () =>
      client.get(`/api/ops/jobs/${encodeURIComponent(input.jobId)}`)
    )
);

server.registerTool(
  'sims4_project_list',
  {
    title: 'List Projects',
    description: 'Lists Sims 4 Translation Hub projects.',
    inputSchema: {
      kind: projectKindSchema.optional(),
      includeArchived: z.boolean().optional(),
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (input) =>
    runApiTool('Projects fetched.', () =>
      client.get('/api/projects', {
        kind: input.kind,
        includeArchived: input.includeArchived,
      })
    )
);

// Mirrors glossaryMatchingFieldsSchema in lib/glossary-status.ts (rootDir is src, so it cannot be imported); the API validates the phrase list.
const glossaryMatchingFields = {
  acceptVariants: z
    .array(z.string().trim().min(1).max(200))
    .max(20)
    .optional()
    .describe('Extra accepted Vietnamese spellings besides vietnameseTerm.'),
  sourceVariants: z
    .array(z.string().trim().min(1).max(200))
    .max(20)
    .optional()
    .describe('Extra English spellings that also match this term.'),
  excludePattern: z
    .string()
    .trim()
    .max(200)
    .nullable()
    .optional()
    .describe(
      'Literal phrases (NOT regex) separated by |, up to 20 phrases of max 60 characters each; matches inside these phrases are ignored. Null clears it on update.'
    ),
  caseSensitive: z.boolean().optional().describe('Match the English term case-sensitively.'),
  ambiguous: z.boolean().optional().describe('Mark the term as ambiguous so it is kept out of locked prompt guidance.'),
};

server.registerTool(
  'sims4_glossary_search',
  {
    title: 'Search Glossary',
    description:
      'Searches Sims 4 glossary terms used to enforce terminology in AI generation and evaluation. Returns accepted terms by default. Excluded terms (status "excluded") are a record only and must not be enforced.',
    inputSchema: {
      projectId: z.string().uuid().optional(),
      query: z.string().trim().max(300).optional(),
      isLocked: z.boolean().optional(),
      status: z.enum(['accepted', 'excluded']).optional(),
      page: z.number().int().min(1).optional(),
      pageSize: z.number().int().min(1).max(200).optional(),
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (input) =>
    runApiTool('Glossary terms fetched.', () =>
      client.get('/api/glossary', {
        projectId: input.projectId,
        query: input.query,
        isLocked: input.isLocked,
        status: input.status ?? 'accepted',
        page: input.page,
        pageSize: input.pageSize,
      })
    )
);

server.registerTool(
  'sims4_glossary_get',
  {
    title: 'Get Glossary Term',
    description: 'Gets a single Sims 4 glossary entry by numeric ID.',
    inputSchema: {
      id: z.number().int().positive(),
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (input) => runApiTool('Glossary term fetched.', () => client.get(`/api/glossary/${input.id}`))
);

server.registerTool(
  'sims4_glossary_create',
  {
    title: 'Create Glossary Term',
    description: 'Creates a Sims 4 glossary term for strict terminology guidance. Requires SIMS4_MCP_ENABLE_WRITES=1.',
    inputSchema: {
      projectId: z.string().uuid().optional(),
      englishTerm: z.string().trim().min(1).max(300),
      vietnameseTerm: z.string().trim().min(1).max(300),
      rulesContext: z.string().trim().max(2000).optional(),
      isLocked: z.boolean().optional(),
      ...glossaryMatchingFields,
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) =>
    runWriteApiTool('sims4_glossary_create', 'Glossary term created.', () =>
      client.post('/api/glossary', {
        projectId: input.projectId,
        englishTerm: input.englishTerm,
        vietnameseTerm: input.vietnameseTerm,
        rulesContext: input.rulesContext,
        isLocked: input.isLocked,
        acceptVariants: input.acceptVariants,
        sourceVariants: input.sourceVariants,
        excludePattern: input.excludePattern,
        caseSensitive: input.caseSensitive,
        ambiguous: input.ambiguous,
      })
    )
);

server.registerTool(
  'sims4_glossary_update',
  {
    title: 'Update Glossary Term',
    description: 'Updates a Sims 4 glossary term. Requires SIMS4_MCP_ENABLE_WRITES=1.',
    inputSchema: {
      id: z.number().int().positive(),
      projectId: z.string().uuid().optional(),
      englishTerm: z.string().trim().min(1).max(300).optional(),
      vietnameseTerm: z.string().trim().min(1).max(300).optional(),
      rulesContext: z.string().trim().max(2000).nullable().optional(),
      isLocked: z.boolean().optional(),
      ...glossaryMatchingFields,
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) =>
    runWriteApiTool('sims4_glossary_update', 'Glossary term updated.', () =>
      client.patch(`/api/glossary/${input.id}`, {
        projectId: input.projectId,
        englishTerm: input.englishTerm,
        vietnameseTerm: input.vietnameseTerm,
        rulesContext: input.rulesContext,
        isLocked: input.isLocked,
        acceptVariants: input.acceptVariants,
        sourceVariants: input.sourceVariants,
        excludePattern: input.excludePattern,
        caseSensitive: input.caseSensitive,
        ambiguous: input.ambiguous,
      })
    )
);

server.registerTool(
  'sims4_glossary_delete',
  {
    title: 'Delete Glossary Term',
    description: 'Deletes a Sims 4 glossary term by numeric ID. Requires SIMS4_MCP_ENABLE_WRITES=1.',
    inputSchema: {
      id: z.number().int().positive(),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) =>
    runBulkDestructiveApiTool('sims4_glossary_delete', 'Glossary term deleted.', () =>
      client.delete(`/api/glossary/${input.id}`)
    )
);

server.registerTool(
  'sims4_glossary_seed_recommended',
  {
    title: 'Seed Recommended Sims Glossary',
    description: 'Seeds a conservative default Sims 4 glossary for protected terms. Requires SIMS4_MCP_ENABLE_WRITES=1.',
    inputSchema: {
      projectId: z.string().uuid().optional(),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (input) =>
    runWriteApiTool('sims4_glossary_seed_recommended', 'Recommended Sims glossary seed completed.', () =>
      client.post('/api/glossary/seed-recommended', {
        projectId: input.projectId,
      })
    )
);

server.registerTool(
  'sims4_workspace_queue_ai_suggestion',
  {
    title: 'Queue AI Suggestion',
    description: 'Queues a single AI suggestion job for a workspace row. Requires SIMS4_MCP_ENABLE_WRITES=1.',
    inputSchema: {
      rowId: z.string().trim().min(1),
      projectId: z.string().uuid().optional(),
      fileId: z.string().uuid().optional(),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) => {
    if (!writesEnabled()) return disabledWriteResult('sims4_workspace_queue_ai_suggestion');

    return runApiTool('AI suggestion job queued.', () =>
      client.post(`/api/workspace/strings/${encodeURIComponent(input.rowId)}/generate-ai-suggestion`, undefined, {
        projectId: input.projectId,
        fileId: input.fileId,
      })
    );
  }
);

server.registerTool(
  'sims4_workspace_queue_evaluation',
  {
    title: 'Queue AI Evaluation',
    description: 'Queues evaluation jobs for translation IDs. Requires SIMS4_MCP_ENABLE_WRITES=1.',
    inputSchema: {
      translationIds: z.array(z.number().int().positive()).min(1).max(1000),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) => {
    if (!writesEnabled()) return disabledWriteResult('sims4_workspace_queue_evaluation');

    return runApiTool('AI evaluation job(s) queued.', () =>
      client.post('/api/workspace/evaluate', {
        translationIds: input.translationIds,
      })
    );
  }
);

server.registerTool(
  'sims4_workspace_evaluate_single',
  {
    title: 'Evaluate One Translation Option',
    description: 'Runs the structured AI evaluator for one English/Vietnamese pair and optionally records the score on a suggestion/history option. Requires SIMS4_MCP_ENABLE_WRITES=1 because it may persist evaluation metadata.',
    inputSchema: {
      projectId: z.string().trim().min(1),
      englishText: z.string().trim().min(1),
      vietnameseText: z.string().trim().min(1),
      translationId: z.number().int().positive().optional(),
      suggestionId: z.number().int().positive().optional(),
      optionKey: optionKeySchema.optional(),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) =>
    runWriteApiTool('sims4_workspace_evaluate_single', 'Single translation option evaluated.', () =>
      client.post('/api/workspace/evaluate-single', {
        projectId: input.projectId,
        englishText: input.englishText,
        vietnameseText: input.vietnameseText,
        translationId: input.translationId,
        suggestionId: input.suggestionId,
        optionKey: input.optionKey,
      })
    )
);

server.registerTool(
  'sims4_workspace_create_suggestion',
  {
    title: 'Create Workspace Suggestion',
    description: 'Creates a human, AI, or translation-memory option for a workspace row. Requires SIMS4_MCP_ENABLE_WRITES=1.',
    inputSchema: {
      rowId: z.string().trim().min(1),
      suggestedText: z.string().trim().min(1),
      source: suggestionSourceSchema.default('human'),
      projectId: z.string().uuid().optional(),
      fileId: z.string().uuid().optional(),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) => {
    if (!writesEnabled()) return disabledWriteResult('sims4_workspace_create_suggestion');

    return runApiTool('Workspace suggestion created.', () =>
      client.post(
        `/api/workspace/strings/${encodeURIComponent(input.rowId)}/suggestions`,
        {
          suggestedText: input.suggestedText,
          source: input.source,
          targetLocale: 'Vietnamese',
        },
        {
          projectId: input.projectId,
          fileId: input.fileId,
        }
      )
    );
  }
);

server.registerTool(
  'sims4_workspace_update_suggestion',
  {
    title: 'Update Workspace Suggestion',
    description: 'Updates the text of an existing workspace suggestion. Requires SIMS4_MCP_ENABLE_WRITES=1.',
    inputSchema: {
      suggestionId: z.number().int().positive(),
      suggestedText: z.string().trim().min(1),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) =>
    runWriteApiTool('sims4_workspace_update_suggestion', 'Workspace suggestion updated.', () =>
      client.patch(`/api/workspace/suggestions/${input.suggestionId}`, {
        suggestedText: input.suggestedText,
      })
    )
);

server.registerTool(
  'sims4_workspace_delete_suggestion',
  {
    title: 'Delete Workspace Suggestion',
    description: 'Deletes an existing workspace suggestion and returns the refreshed workspace row metadata. Requires SIMS4_MCP_ENABLE_WRITES=1.',
    inputSchema: {
      suggestionId: z.number().int().positive(),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) =>
    runBulkDestructiveApiTool('sims4_workspace_delete_suggestion', 'Workspace suggestion deleted.', () =>
      client.delete(`/api/workspace/suggestions/${input.suggestionId}`)
    )
);

server.registerTool(
  'sims4_workspace_approve_suggestion',
  {
    title: 'Approve Workspace Suggestion',
    description: 'Approves an existing suggestion and syncs the workspace row. Requires SIMS4_MCP_ENABLE_WRITES=1.',
    inputSchema: {
      suggestionId: z.number().int().positive(),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) => {
    if (!writesEnabled()) return disabledWriteResult('sims4_workspace_approve_suggestion');

    return runApiTool('Workspace suggestion approved.', () =>
      client.post(`/api/workspace/suggestions/${input.suggestionId}/approve`)
    );
  }
);

server.registerTool(
  'sims4_workspace_approve_string',
  {
    title: 'Approve Workspace String Draft',
    description: 'Approves the active draft/needs-review translation for one workspace translation ID. Requires SIMS4_MCP_ENABLE_WRITES=1.',
    inputSchema: {
      translationId: z.number().int().positive(),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) =>
    runWriteApiTool('sims4_workspace_approve_string', 'Workspace string approved.', () =>
      client.post(`/api/workspace/strings/${input.translationId}/approve`)
    )
);

server.registerTool(
  'sims4_workspace_bulk_approve_strings',
  {
    title: 'Bulk Approve Workspace Strings',
    description: 'Approves active drafts/needs-review translations for up to 1000 translation IDs. Requires SIMS4_MCP_ENABLE_WRITES=1.',
    inputSchema: {
      translationIds: z.array(z.number().int().positive()).min(1).max(1000),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) =>
    runWriteApiTool('sims4_workspace_bulk_approve_strings', 'Workspace strings bulk approved.', () =>
      client.post('/api/workspace/strings/bulk-approve', {
        ids: input.translationIds,
      })
    )
);

server.registerTool(
  'sims4_workspace_bulk_unapprove_strings',
  {
    title: 'Bulk Unapprove Workspace Strings',
    description: 'Moves approved translations back out of approved state for up to 1000 translation IDs. Requires SIMS4_MCP_ENABLE_WRITES=1.',
    inputSchema: {
      translationIds: z.array(z.number().int().positive()).min(1).max(1000),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) =>
    runBulkDestructiveApiTool('sims4_workspace_bulk_unapprove_strings', 'Workspace strings bulk unapproved.', () =>
      client.post('/api/workspace/strings/bulk-unapprove', {
        ids: input.translationIds,
      })
    )
);

server.registerTool(
  'sims4_queue_cancel_queued',
  {
    title: 'Cancel Queued AI Jobs',
    description: 'Cancels waiting/delayed AI jobs while leaving active jobs untouched. Requires SIMS4_MCP_ENABLE_WRITES=1.',
    inputSchema: {},
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async () => {
    if (!writesEnabled()) return disabledWriteResult('sims4_queue_cancel_queued');

    return runApiTool('Queued AI jobs cancelled.', () => client.post('/api/workspace/queue-cancel'));
  }
);

server.registerTool(
  'sims4_dictionary_reference_reindex',
  {
    title: 'Queue Dictionary Reference Reindex',
    description: 'Queues, resumes, or stale-refreshes an English-first dictionary reference embedding reindex after app preflight passes. Requires SIMS4_MCP_ENABLE_WRITES=1.',
    inputSchema: {
      limit: z.number().int().min(1).max(500).optional(),
      mode: z.enum(['new', 'resume', 'stale']).optional().default('new'),
      runId: z.string().trim().optional(),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) =>
    runWriteApiTool('sims4_dictionary_reference_reindex', 'Dictionary reference reindex queued.', () =>
      client.post('/api/dictionary/reference-reindex', {
        limit: input.limit,
        mode: input.mode,
        runId: input.runId,
      })
      )
);

server.registerTool(
  'sims4_dictionary_reference_reset',
  {
    title: 'Reset Dictionary Reference Vector Data',
    description: 'Deletes dictionary reference embeddings/failures/runs for a scoped reset. Full reset requires confirmation RESET_DICTIONARY_VECTOR_INDEX. Requires SIMS4_MCP_ENABLE_WRITES=1.',
    inputSchema: {
      scope: dictionaryResetScopeSchema,
      confirmation: z.string().trim().optional(),
      sourceIds: z.array(z.string().trim().min(1)).min(1).max(1000).optional(),
      runId: z.string().trim().min(1).optional(),
      pack: z.string().trim().min(1).optional(),
      locale: z.string().trim().min(1).optional(),
      model: z.string().trim().min(1).optional(),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) =>
    runBulkDestructiveApiTool('sims4_dictionary_reference_reset', 'Dictionary reference vector reset completed.', () =>
      client.post('/api/dictionary/reference-reindex/reset', {
        scope: input.scope,
        confirmation: input.confirmation,
        sourceIds: input.sourceIds,
        runId: input.runId,
        pack: input.pack,
        locale: input.locale,
        model: input.model,
      })
    )
);

server.registerTool(
  'sims4_semantic_memory_backfill_approved',
  {
    title: 'Queue Approved Semantic Memory Backfill',
    description: 'Queues semantic-index jobs for approved translations missing high-confidence semantic memory. Requires SIMS4_MCP_ENABLE_WRITES=1.',
    inputSchema: {
      limit: z.number().int().min(1).max(500).optional(),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (input) =>
    runWriteApiTool('sims4_semantic_memory_backfill_approved', 'Semantic memory backfill queued.', () =>
      client.post('/api/semantic-memory/backfill-approved', {
        limit: input.limit,
      })
    )
);

server.registerTool(
  'sims4_ops_cancel_job',
  {
    title: 'Cancel Ops Job',
    description: 'Cancels one worker job through the Ops API. Use this only for a specific job ID after inspecting queue state. Requires SIMS4_MCP_ENABLE_WRITES=1.',
    inputSchema: {
      jobId: z.string().trim().min(1),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) =>
    runWriteApiTool('sims4_ops_cancel_job', 'Ops job cancel requested.', () =>
      client.post(`/api/ops/jobs/${encodeURIComponent(input.jobId)}/cancel`)
    )
);

server.registerTool(
  'sims4_ops_retry_job',
  {
    title: 'Retry Ops Job',
    description: 'Retries one failed worker job through the Ops API. Requires SIMS4_MCP_ENABLE_WRITES=1.',
    inputSchema: {
      jobId: z.string().trim().min(1),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) =>
    runWriteApiTool('sims4_ops_retry_job', 'Ops job retry requested.', () =>
      client.post(`/api/ops/jobs/${encodeURIComponent(input.jobId)}/retry`)
    )
);

const transport = new StdioServerTransport();
await server.connect(transport);

function settle(result: PromiseSettledResult<ApiEnvelope>) {
  if (result.status === 'fulfilled') {
    return {
      ok: true,
      payload: result.value,
    };
  }

  if (result.reason instanceof Sims4HubHttpError) {
    return {
      ok: false,
      error: result.reason.message,
      status: result.reason.status,
      payload: result.reason.payload,
    };
  }

  return {
    ok: false,
    error: result.reason instanceof Error ? result.reason.message : 'Unknown error',
  };
}
