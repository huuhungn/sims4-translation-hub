export const WORKSPACE_SCOPE_QUERY_KEYS = ['kind', 'projectId', 'fileId', 'packs'] as const;

export type WorkspaceScopeQueryKey = (typeof WORKSPACE_SCOPE_QUERY_KEYS)[number];

export interface WorkspaceFocusTarget {
  translationId?: number | string | null;
  instanceId?: string | null;
  pack?: string | null;
  sourceScopeKind?: string | null;
  sourceScopeKey?: string | null;
  projectId?: string | null;
  fileId?: string | null;
}

function toSearchParams(input: URLSearchParams | string): URLSearchParams {
  return typeof input === 'string' ? new URLSearchParams(input) : new URLSearchParams(input.toString());
}

export function getWorkspaceScopeSearchParams(input: URLSearchParams | string): URLSearchParams {
  const source = toSearchParams(input);
  const scoped = new URLSearchParams();

  for (const key of WORKSPACE_SCOPE_QUERY_KEYS) {
    const value = source.get(key);
    if (value) {
      scoped.set(key, value);
    }
  }

  return scoped;
}

export function buildWorkspaceScopedHref(pathname: string, input: URLSearchParams | string): string {
  const query = getWorkspaceScopeSearchParams(input).toString();
  return query ? `${pathname}?${query}` : pathname;
}

export function buildWorkspaceFocusHref(target: WorkspaceFocusTarget): string {
  const params = new URLSearchParams();
  const translationId =
    typeof target.translationId === 'number'
      ? String(target.translationId)
      : target.translationId?.trim();
  const instanceId = target.instanceId?.trim();
  const pack = target.pack?.trim();
  const sourceScopeKind = target.sourceScopeKind?.trim();
  const sourceScopeKey = target.sourceScopeKey?.trim();
  const projectId = target.projectId?.trim();
  const fileId = target.fileId?.trim();

  if (instanceId) params.set('focusInstanceId', instanceId);
  if (translationId) params.set('focusTranslationId', translationId);
  if (pack) params.set('focusPack', pack);
  if (sourceScopeKind) params.set('focusSourceScopeKind', sourceScopeKind);
  if (sourceScopeKey) params.set('focusSourceScopeKey', sourceScopeKey);
  if (projectId) params.set('projectId', projectId);
  if (fileId) params.set('fileId', fileId);

  const query = params.toString();
  return query ? `/workspace?${query}` : '/workspace';
}
