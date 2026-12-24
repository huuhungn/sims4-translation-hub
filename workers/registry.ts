import type { Worker } from 'bullmq';

export type ProcessQueue = 'eval' | 'semantic' | 'dictionary' | 'batch' | 'ai' | 'bulk' | 'knowledge' | 'probe';
export type AnyWorker = Worker<unknown, unknown, string>;

export interface WorkerRegistryEntry {
  /** `PROCESS_QUEUES` selector. */
  queue: ProcessQueue;
  /** Prefix of the job log lines (`attachWorkerLogging`). */
  logLabel: string;
  /** Name used in the "Registered <label> worker." startup line and the started-worker list. */
  label: string;
  /** Part of the local (non-Docker) default selection. */
  localSafe: boolean;
  load: () => Promise<AnyWorker>;
}

// Bootstrap order. Worker modules read env and open connections at import, so `load` imports them lazily, after
// `loadLocalEnvFile()`; this file imports nothing at runtime. The probe row exists only on the SCRATCH stack, where
// docker-compose.scratch.yml sets `SCRATCH_PROBE_QUEUE`.
export const WORKER_REGISTRY: readonly WorkerRegistryEntry[] = [
  {
    queue: 'eval',
    logLabel: 'AI Eval Worker',
    label: 'AI evaluation',
    localSafe: true,
    load: async () => (await import('./evaluation.worker')).evaluationWorker as AnyWorker,
  },
  {
    queue: 'semantic',
    logLabel: 'Semantic Index Worker',
    label: 'semantic index',
    localSafe: true,
    load: async () => (await import('./semantic-index.worker')).semanticIndexWorker as AnyWorker,
  },
  {
    queue: 'dictionary',
    logLabel: 'Dictionary Reference Worker',
    label: 'dictionary reference index',
    localSafe: false,
    load: async () =>
      (await import('./dictionary-reference-index.worker')).dictionaryReferenceIndexWorker as AnyWorker,
  },
  {
    queue: 'batch',
    logLabel: 'Batch Translate Worker',
    label: 'batch translate',
    localSafe: true,
    load: async () => (await import('./batch-translate.worker')).batchTranslateWorker as AnyWorker,
  },
  {
    queue: 'ai',
    logLabel: 'Workspace AI Worker',
    label: 'workspace AI generation',
    localSafe: true,
    load: async () => (await import('./workspace-ai-generation.worker')).workspaceAiGenerationWorker as AnyWorker,
  },
  {
    queue: 'bulk',
    logLabel: 'Workspace Bulk AI Worker',
    label: 'workspace bulk AI',
    localSafe: true,
    load: async () => (await import('./workspace-bulk-ai.worker')).workspaceBulkAiWorker as AnyWorker,
  },
  {
    queue: 'knowledge',
    logLabel: 'Knowledge Sync Worker',
    label: 'knowledge sync',
    localSafe: true,
    load: async () => (await import('./knowledge-sync.worker')).knowledgeSyncWorker as AnyWorker,
  },
  ...(process.env.SCRATCH_PROBE_QUEUE === '1'
    ? [
        {
          queue: 'probe' as const,
          logLabel: 'Scratch Probe Worker',
          label: 'scratch probe',
          localSafe: false,
          load: async () => (await import('./scratch-probe.worker')).scratchProbeWorker as AnyWorker,
        },
      ]
    : []),
];
