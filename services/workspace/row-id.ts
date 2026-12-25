import { ValidationError } from '@/lib/errors';

export function makeTargetRowId(id: number): string {
  return `target:${id}`;
}

export function makeSourceRowId(sourceId: string): string {
  return `source:${sourceId}`;
}

export function parseWorkspaceRowId(rowId: string | number): { kind: 'target'; id: number } | { kind: 'source'; sourceId: string } {
  if (typeof rowId === 'number') {
    return { kind: 'target', id: rowId };
  }

  const decoded = decodeURIComponent(String(rowId));
  if (/^\d+$/.test(decoded)) {
    return { kind: 'target', id: Number(decoded) };
  }
  if (decoded.startsWith('target:')) {
    const id = Number(decoded.slice('target:'.length));
    if (Number.isInteger(id) && id > 0) {
      return { kind: 'target', id };
    }
  }
  if (decoded.startsWith('source:')) {
    const sourceId = decoded.slice('source:'.length).trim();
    if (sourceId) {
      return { kind: 'source', sourceId };
    }
  }

  throw new ValidationError('Invalid workspace row id.');
}

export function getUniquePositiveIds(ids: number[]): number[] {
  return [...new Set(ids)].filter((id) => Number.isInteger(id) && id > 0);
}

export function getPage(page?: number): number {
  return page && page > 0 ? page : 1;
}

export function getPageSize(limit?: number): number {
  if (!limit || limit <= 0) return 100;
  return Math.min(limit, 1000);
}
