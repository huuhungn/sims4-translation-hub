import type {
  ApprovedQualityAuditResponse,
  WorkspaceBatchTranslateResponse,
  WorkspaceBulkApprovalRevertResponse,
  WorkspaceBulkApproveResponse,
  WorkspaceBulkDeleteConfirmationResponse,
  WorkspaceBulkDeleteResponse,
  WorkspaceBulkUnapproveResponse,
  WorkspaceDeleteResponse,
  WorkspaceEvaluateResponse,
  WorkspaceEvaluationClearResponse,
  WorkspaceFocusResponse,
  WorkspaceMemoryDeleteResponse,
  WorkspaceMutationResponse,
  WorkspaceQueueCancelResponse,
  WorkspaceSingleEvaluationResponse,
  WorkspaceSuggestionApproveResponse,
  WorkspaceSuggestionCreateResponse,
  WorkspaceSuggestionDeleteResponse,
  WorkspaceSyncResponse,
} from '@/contracts/workspace';
import type { BulkApprovalUndoEntry } from '@/lib/bulk-approval-undo';
import type { LintDismissals } from '@/lib/lint-dismissal';
import type { CandidateScore, TranslationSuggestionSource } from '@/types';
import { EDITOR_ID } from '@/app/workspace/_lib/constants';
import { getErrorMessageFromPayload } from '@/app/workspace/_lib/labels';
import type { GlossaryListResponse } from '@/app/workspace/_lib/text-highlight';
import type { WorkspaceBulkDeleteScope } from '@/app/workspace/_lib/types';

// The workspace page's calls to the server. Each returns the answer's `data`, or throws an Error whose message the page
// shows: the server's own message, else the fallback named here.

type ApiResponse = { success: boolean; data?: unknown; error?: { message?: string } };
type RowScope = { projectId: string | null; fileId: string | null };
type FilterSelection = { mode: 'filter'; filters: Record<string, string | string[] | undefined> };

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const EDITOR_HEADERS = { 'x-editor-id': EDITOR_ID };
const EDITOR_JSON_HEADERS = { ...JSON_HEADERS, ...EDITOR_HEADERS };

async function readJsonResponse<T>(response: Response, context: string): Promise<T> {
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

function rowScopeQuery({ projectId, fileId }: RowScope): string {
  const params = new URLSearchParams();
  if (projectId) params.set('projectId', projectId);
  if (fileId) params.set('fileId', fileId);
  const query = params.toString();
  return query ? `?${query}` : '';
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

/** Writes one text over the text the page showed. Returns what the server stored, or null when the row changed or went away. */
export async function saveRowText(rowId: string, { previous, next }: { previous: string; next: string }): Promise<string | null> {
  const url = `/api/workspace/strings/${encodeURIComponent(rowId)}`;
  const response = await fetch(url, {
    method: 'PATCH',
    headers: EDITOR_JSON_HEADERS,
    body: JSON.stringify({ vietnameseText: next, expectedText: previous }),
  });
  if (response.status === 409 || response.status === 404) return null;
  const data = await readData<ApiResponse & { data?: { vietnameseText: string } }>(response, url, 'Không ghi được dòng này.');
  return data.vietnameseText;
}

export async function createSuggestion(
  rowId: string,
  scope: RowScope,
  request: { suggestedText: string; source: TranslationSuggestionSource; sourceId?: string; targetLocale: string }
) {
  const response = await fetch(
    `/api/workspace/strings/${encodeURIComponent(rowId)}/suggestions${rowScopeQuery(scope)}`,
    { method: 'POST', headers: EDITOR_JSON_HEADERS, body: JSON.stringify(request) }
  );
  return readData<WorkspaceSuggestionCreateResponse>(
    response,
    `/api/workspace/strings/${rowId}/suggestions`,
    'Không tạo được gợi ý'
  );
}

export async function generateAiSuggestion(rowId: string, scope: RowScope) {
  const response = await fetch(
    `/api/workspace/strings/${encodeURIComponent(rowId)}/generate-ai-suggestion${rowScopeQuery(scope)}`,
    { method: 'POST', headers: EDITOR_JSON_HEADERS, body: JSON.stringify({}) }
  );
  return readData<WorkspaceSuggestionCreateResponse>(
    response,
    `/api/workspace/strings/${rowId}/generate-ai-suggestion`,
    'Không tạo được gợi ý AI'
  );
}

export async function refineSuggestion(rowId: string, suggestionId: number) {
  const response = await fetch(
    `/api/workspace/strings/${encodeURIComponent(rowId)}/refine-suggestion`,
    { method: 'POST', headers: EDITOR_JSON_HEADERS, body: JSON.stringify({ suggestionId }) }
  );
  return readData<WorkspaceSuggestionCreateResponse>(
    response,
    `/api/workspace/strings/${rowId}/refine-suggestion`,
    'Không viết lại được phương án theo lỗi AI nêu'
  );
}

export async function approveSuggestion(suggestionId: number, warningOverrideReason?: string) {
  const url = `/api/workspace/suggestions/${suggestionId}/approve`;
  const response = await fetch(url, {
    method: 'POST',
    headers: warningOverrideReason ? EDITOR_JSON_HEADERS : EDITOR_HEADERS,
    body: warningOverrideReason ? JSON.stringify({ warningOverrideReason }) : undefined,
  });
  return readData<WorkspaceSuggestionApproveResponse>(response, url, 'Không duyệt được gợi ý');
}

export async function deleteSuggestion(suggestionId: number) {
  const url = `/api/workspace/suggestions/${suggestionId}`;
  const response = await fetch(url, { method: 'DELETE', headers: EDITOR_HEADERS });
  return readData<WorkspaceSuggestionDeleteResponse>(response, url, 'Không xóa được gợi ý');
}

export async function evaluateSuggestion(request: {
  projectId: string | null;
  englishText: string;
  vietnameseText: string;
  translationId?: number;
  optionKey?: string;
  suggestionId?: number;
}) {
  const url = '/api/workspace/evaluate-single';
  const response = await fetch(url, { method: 'POST', headers: EDITOR_JSON_HEADERS, body: JSON.stringify(request) });
  return readData<WorkspaceSingleEvaluationResponse>(response, url, 'Không chấm điểm được gợi ý');
}

export async function clearEvaluationScores(request: { translationId: number; optionKey?: string }) {
  const url = '/api/workspace/evaluation-scores';
  const response = await fetch(url, { method: 'DELETE', headers: EDITOR_JSON_HEADERS, body: JSON.stringify(request) });
  return readData<WorkspaceEvaluationClearResponse>(response, url, 'Không xóa được điểm chấm AI');
}

/** `sourceText` and `targetText` are the text the reviewer saw: the server refuses when the row has changed since. */
export async function setLintDismissal(
  translationId: number,
  dismiss: boolean,
  request: { code: string; sourceText: string; targetText: string }
) {
  const url = `/api/workspace/strings/${translationId}/lint-dismissals`;
  const response = await fetch(url, {
    method: dismiss ? 'POST' : 'DELETE',
    headers: EDITOR_JSON_HEADERS,
    body: JSON.stringify(request),
  });
  return readData<ApiResponse & { data?: { lintDismissals: LintDismissals } }>(
    response,
    url,
    'Không lưu được thao tác bỏ qua cảnh báo'
  );
}

export async function unapproveString(translationId: number) {
  const url = `/api/workspace/strings/${translationId}/unapprove`;
  const response = await fetch(url, { method: 'POST', headers: EDITOR_JSON_HEADERS });
  return readData<WorkspaceMutationResponse>(response, url, 'Không bỏ duyệt được bản dịch');
}

export async function deleteString(translationId: number) {
  const url = `/api/workspace/strings/${translationId}`;
  const response = await fetch(url, { method: 'DELETE', headers: EDITOR_HEADERS });
  return readData<WorkspaceDeleteResponse>(response, `${url} delete`, 'Không xóa được bản dịch');
}

export async function deleteSemanticMemory(memoryId: number) {
  const url = `/api/workspace/memory/${memoryId}`;
  const response = await fetch(url, { method: 'DELETE', headers: EDITOR_HEADERS });
  return readData<WorkspaceMemoryDeleteResponse>(response, url, 'Không xóa được bản ghi bộ nhớ vector.');
}

export async function bulkApprove(ids: number[]) {
  const url = '/api/workspace/strings/bulk-approve';
  const response = await fetch(url, { method: 'POST', headers: EDITOR_JSON_HEADERS, body: JSON.stringify({ ids }) });
  return readData<WorkspaceBulkApproveResponse>(response, url, 'Không duyệt hàng loạt được các bản dịch');
}

export async function bulkApproveBest(ids: number[]) {
  const url = '/api/workspace/strings/bulk-approve-best';
  const response = await fetch(url, { method: 'POST', headers: EDITOR_JSON_HEADERS, body: JSON.stringify({ ids }) });
  return readData<WorkspaceBulkApproveResponse>(response, url, 'Không duyệt hàng loạt được phương án tốt nhất');
}

export async function revertBulkApprove(entries: BulkApprovalUndoEntry[]) {
  const response = await fetch('/api/workspace/strings/bulk-approve/revert', {
    method: 'POST',
    headers: EDITOR_JSON_HEADERS,
    body: JSON.stringify({ entries }),
  });
  return readData<WorkspaceBulkApprovalRevertResponse>(
    response,
    '/api/workspace/strings/bulk-approve/revert',
    'Không hoàn tác được lần duyệt hàng loạt.'
  );
}

export async function bulkUnapprove(ids: number[]) {
  const url = '/api/workspace/strings/bulk-unapprove';
  const response = await fetch(url, { method: 'POST', headers: EDITOR_JSON_HEADERS, body: JSON.stringify({ ids }) });
  return readData<WorkspaceBulkUnapproveResponse>(response, url, 'Không bỏ duyệt hàng loạt được các bản dịch');
}

/** Counts what a delete of the whole scope would remove, and returns the token that confirms exactly that. */
export async function confirmBulkDelete(scope: WorkspaceBulkDeleteScope) {
  const url = '/api/workspace/strings/bulk-delete/confirmation';
  const response = await fetch(url, { method: 'POST', headers: EDITOR_JSON_HEADERS, body: JSON.stringify(scope) });
  return readData<WorkspaceBulkDeleteConfirmationResponse>(response, url, 'Không đếm được số chuỗi sẽ xóa');
}

export async function bulkDelete(
  request: { ids: number[] } | (WorkspaceBulkDeleteScope & { confirmationToken: string })
) {
  const url = '/api/workspace/strings/bulk-delete';
  const response = await fetch(url, { method: 'POST', headers: EDITOR_JSON_HEADERS, body: JSON.stringify(request) });
  const payload = await readJsonResponse<WorkspaceBulkDeleteResponse>(response, url);
  if (!response.ok || !payload.success || !payload.data) {
    throw new Error(
      response.status === 409
        ? 'Chưa xóa chuỗi nào: xác nhận đã hết hạn hoặc số chuỗi trong phạm vi vừa thay đổi. Hãy đóng hộp thoại rồi bấm xóa lại.'
        : getErrorMessageFromPayload(payload, 'Không xóa hàng loạt được các bản dịch')
    );
  }
  return payload.data;
}

export async function cancelQueuedJobs() {
  const url = '/api/workspace/queue-cancel';
  const response = await fetch(url, { method: 'POST' });
  return readData<WorkspaceQueueCancelResponse>(response, url, 'Không hủy được các tác vụ đang chờ');
}

export async function fetchRowToOpen(translationId: number) {
  const url = `/api/workspace/focus?focusTranslationId=${translationId}`;
  const response = await fetch(url, { cache: 'no-store' });
  return readData<WorkspaceFocusResponse>(response, url, 'Không mở được dòng này.');
}

/** Returns the raw answer: the body is the file and the counts are in its headers. */
export async function requestExport(
  target: string,
  format: 'package' | 'stbl',
  test: boolean,
  mod: { fileId: string; modPackage: File } | null
): Promise<Response> {
  let response: Response;
  if (mod) {
    const form = new FormData();
    form.set('file_id', mod.fileId);
    form.set('mod', mod.modPackage);
    if (test) form.set('test', '1');
    response = await fetch('/api/workspace/export', { method: 'POST', body: form });
  } else {
    response = await fetch(`/api/workspace/export?${target}&format=${format}${test ? '&test=1' : ''}`);
  }
  if (!response.ok) {
    const payload = await readJsonResponse<{ error?: { message?: string } }>(response, '/api/workspace/export');
    throw new Error(getErrorMessageFromPayload(payload, 'Xuất thất bại.'));
  }
  return response;
}
