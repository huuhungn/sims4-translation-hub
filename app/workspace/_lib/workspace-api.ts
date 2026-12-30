import type {
  ApprovedQualityAuditResponse,
  WorkspaceBatchTranslateResponse,
  WorkspaceEvaluateResponse,
  WorkspaceFocusResponse,
  WorkspaceSyncResponse,
} from '@/contracts/workspace';
import type { CandidateScore } from '@/types';
import { EDITOR_ID } from '@/app/workspace/_lib/constants';
import { getErrorMessageFromPayload } from '@/app/workspace/_lib/labels';
import type { GlossaryListResponse } from '@/app/workspace/_lib/text-highlight';

// The workspace page's calls to the server. Each returns the answer's `data`, or throws an Error whose message the page
// shows: the server's own message, else the fallback named here.

type ApiResponse = { success: boolean; data?: unknown; error?: { message?: string } };
type FilterSelection = { mode: 'filter'; filters: Record<string, string | string[] | undefined> };

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const EDITOR_HEADERS = { 'x-editor-id': EDITOR_ID };
const EDITOR_JSON_HEADERS = { ...JSON_HEADERS, ...EDITOR_HEADERS };

export async function readJsonResponse<T>(response: Response, context: string): Promise<T> {
  const contentType = response.headers.get('content-type') ?? '';
  const rawBody = await response.text();

  if (!contentType.toLowerCase().includes('application/json')) {
    console.error('Server returned non-JSON response', {
      context,
      status: response.status,
      contentType,
      bodyPreview: rawBody.slice(0, 1000),
    });
    throw new Error(`Lỗi máy chủ (${response.status}): nhận phản hồi không phải JSON từ ${context}.`);
  }

  try {
    return JSON.parse(rawBody) as T;
  } catch (error) {
    console.error('Server returned invalid JSON payload', {
      context,
      status: response.status,
      parseError: error instanceof Error ? error.message : String(error),
      bodyPreview: rawBody.slice(0, 1000),
    });
    throw new Error(`Lỗi máy chủ (${response.status}): nhận phản hồi JSON không hợp lệ từ ${context}.`);
  }
}

async function readData<T extends ApiResponse>(
  response: Response,
  context: string,
  fallback: string
): Promise<NonNullable<T['data']>> {
  const payload = await readJsonResponse<T>(response, context);
  if (!response.ok || !payload.success || !payload.data) {
    throw new Error(getErrorMessageFromPayload(payload, fallback));
  }
  return payload.data;
}

export async function fetchAcceptedGlossary(projectId: string | null, signal: AbortSignal) {
  const params = new URLSearchParams({ pageSize: '200', status: 'accepted' });
  if (projectId) params.set('projectId', projectId);
  const response = await fetch(`/api/glossary?${params.toString()}`, { cache: 'no-store', signal });
  const payload = (await response.json()) as GlossaryListResponse;
  if (!response.ok || !payload.success || !Array.isArray(payload.data)) {
    throw new Error(getErrorMessageFromPayload(payload, 'Không tải được bảng thuật ngữ.'));
  }
  return payload.data;
}

export async function resolveFocusTarget(params: URLSearchParams, signal: AbortSignal) {
  const response = await fetch(`/api/workspace/focus?${params.toString()}`, { cache: 'no-store', signal });
  const payload = (await response.json()) as WorkspaceFocusResponse;
  if (!response.ok || !payload.success || !payload.data) {
    throw new Error(getErrorMessageFromPayload(payload, 'Không xác định được dòng cần mở trong Không gian dịch.'));
  }
  return payload.data;
}

export async function fetchApprovedCounts() {
  const url = '/api/workspace/approved-counts';
  const response = await fetch(url, { cache: 'no-store' });
  return readData<ApiResponse & { data?: Record<string, number> }>(response, url, 'Không tải được số chuỗi đã duyệt.');
}

export async function syncFromDictionary(fileId: string) {
  const url = '/api/workspace/sync-from-dictionary';
  const response = await fetch(url, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ fileId }) });
  return readData<WorkspaceSyncResponse>(
    response,
    `${url} selected file`,
    'Không đồng bộ được Không gian dịch từ Từ điển.'
  );
}

export async function fetchApprovedQualityAudit() {
  const response = await fetch('/api/workspace/approved-quality-audit?maxFindings=1000', { cache: 'no-store' });
  return readData<ApprovedQualityAuditResponse>(
    response,
    '/api/workspace/approved-quality-audit',
    'Không tải được kết quả kiểm tra chất lượng dòng đã duyệt'
  );
}

export async function queueEvaluation(
  request: ({ translationIds: number[] } | { selection: FilterSelection }) & {
    autoApprove: boolean;
    forceApprove: boolean;
    rowTimeoutMs?: number;
    evaluationMode?: CandidateScore['evaluationMode'];
    chunkSize?: number;
    runCircuitKey?: string;
  }
) {
  const url = '/api/workspace/evaluate';
  const response = await fetch(url, { method: 'POST', headers: EDITOR_JSON_HEADERS, body: JSON.stringify(request) });
  return readData<WorkspaceEvaluateResponse>(
    response,
    url,
    'selection' in request
      ? 'Không xếp hàng được việc chấm điểm AI hàng loạt'
      : 'Không xếp hàng được tác vụ chấm điểm AI'
  );
}

export async function queueBatchTranslate(request: { translationIds: number[] } | { selection: FilterSelection }) {
  const url = '/api/workspace/batch-translate';
  const filterScope = 'selection' in request;
  const response = await fetch(url, {
    method: 'POST',
    // Listed rows have always been sent without the editor id.
    headers: filterScope ? EDITOR_JSON_HEADERS : JSON_HEADERS,
    body: JSON.stringify(request),
  });
  return readData<WorkspaceBatchTranslateResponse>(
    response,
    url,
    filterScope ? 'Không xếp hàng được việc dịch AI hàng loạt' : 'Không xếp hàng được tác vụ dịch AI hàng loạt'
  );
}
