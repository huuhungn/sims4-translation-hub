import path from 'node:path';

// SPEC default 15: runtime state stays in `.omx` (relative to the process cwd, mounted at /app/.omx in compose);
// SIMS4_HUB_RUNTIME_DIR only overrides the root, so an unset or blank value keeps today's paths.
export function resolveRuntimeDir(value: string | undefined): string {
  return value?.trim() || '.omx';
}

export const RUNTIME_DIR = resolveRuntimeDir(process.env.SIMS4_HUB_RUNTIME_DIR);
export const RUNTIME_STATE_DIR = path.join(RUNTIME_DIR, 'state');
export const RUNTIME_REPORT_DIR = path.join(RUNTIME_DIR, 'reports');
