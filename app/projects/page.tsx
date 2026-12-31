'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  FolderKanban,
  Loader2,
  PencilLine,
  Plus,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { AppErrorBoundary } from '@/components/AppErrorBoundary';
import { AdminEmptyState } from '@/components/admin/AdminEmptyState';
import { AdminLoadFailedState } from '@/components/admin/AdminLoadFailedState';
import { AdminFormDialog } from '@/components/admin/AdminFormDialog';
import { AdminInfoCallout } from '@/components/admin/AdminInfoCallout';
import { AdminPageShell } from '@/components/admin/AdminPageShell';
import { AdminSearchInput } from '@/components/admin/AdminSearchInput';
import { AdminToolbar } from '@/components/admin/AdminToolbar';
import { AdminWorkflowSteps, type AdminWorkflowStep } from '@/components/admin/AdminWorkflowSteps';
import { getRequestErrorMessage, readJson } from '@/lib/api-response';
import { cn } from '@/lib/utils';
import { WorkspaceConfirmDialog } from '@/components/workspace/WorkspaceConfirmDialog';
import type { ProjectKind, ProjectSourceFormat, SourceScopeKind } from '@/types';

type ProjectItem = {
  id: string;
  key: string;
  name: string;
  kind: ProjectKind;
  namespace: string | null;
  author: string | null;
};

type ProjectFileItem = {
  id: string;
  projectId: string;
  slug: string;
  title: string;
  sourceFormat: ProjectSourceFormat;
  sourceScopeKind: SourceScopeKind;
  sourceScopeKey: string;
  importedAt: string | null;
};

type ProjectsPageMode = 'browse' | 'create';

type ProjectResponse = {
  success: boolean;
  data?: ProjectItem[];
  error?: { message?: string };
};

type ProjectFilesResponse = {
  success: boolean;
  data?: ProjectFileItem[];
  error?: { message?: string };
};

type CreateProjectResponse = {
  success: boolean;
  data?: ProjectItem;
  error?: { message?: string };
};

type GenerateIdentifiersResponse = {
  success: boolean;
  data?: {
    modId: string;
    modPrefix: string;
  };
  error?: { message?: string };
};

type ImportProjectFileResponse = {
  success: boolean;
  data?: {
    receivedCount: number;
    insertedCount: number;
    updatedCount: number;
    projectedCount: number;
    fileCreated: boolean;
    file: {
      id: string;
      projectId: string;
      title: string;
      sourceScopeKind: 'pack' | 'mod_file';
      sourceScopeKey: string;
    };
  };
  error?: { message?: string };
};

type DeleteProjectResponse = {
  success: boolean;
  data?: {
    projectId: string;
    projectName: string;
    deletedFiles: number;
    deletedSourceStrings: number;
    deletedTranslations: number;
  };
  error?: { message?: string };
};

type DeleteConfirmationResponse = {
  success: boolean;
  data?: { confirmationToken: string; translationCount: number };
  error?: { message?: string };
};

type UpdateProjectResponse = {
  success: boolean;
  data?: ProjectItem;
  error?: { message?: string };
};

type ConfirmState =
  | {
      projectId: string;
      projectName: string;
      confirmationToken: string;
      translationCount: number;
    }
  | null;

function formatFileFormat(value: ProjectSourceFormat): string {
  switch (value) {
    case 'csv':
      return 'CSV';
    case 'xlsx':
      return 'Excel';
    case 'json':
      return 'JSON';
    case 'stbl':
      return 'STBL';
    default:
      return 'Xuất từ package';
  }
}

function formatImportedAt(value: string | null): string {
  if (!value) {
    return 'Không rõ ngày nhập';
  }

  return new Date(value).toLocaleString('vi-VN');
}

export default function ProjectsPage() {
  const [mode, setMode] = useState<ProjectsPageMode>('browse');
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [filesByProject, setFilesByProject] = useState<Record<string, ProjectFileItem[]>>({});
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [createSubmitPhase, setCreateSubmitPhase] = useState<'idle' | 'generating' | 'creating'>('idle');
  const [importing, setImporting] = useState(false);
  const [deletingProjectId, setDeletingProjectId] = useState<string | null>(null);
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [updatingProject, setUpdatingProject] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [identifierRequestError, setIdentifierRequestError] = useState<string | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmState>(null);
  const [projectForm, setProjectForm] = useState({
    key: '',
    name: '',
      namespace: '',
      author: '',
  });
  const [editForm, setEditForm] = useState({
    key: '',
    name: '',
    namespace: '',
    author: '',
  });
  const [selectedExistingFileId, setSelectedExistingFileId] = useState('');
  const [showAdvancedSettings, setShowAdvancedSettings] = useState(false);

  const filteredProjects = useMemo(() => {
    const normalizedSearch = searchQuery.trim().toLowerCase();
    if (!normalizedSearch) {
      return projects;
    }

    return projects.filter((project) =>
      [project.name, project.key, project.author ?? '']
        .join(' ')
        .toLowerCase()
        .includes(normalizedSearch)
    );
  }, [projects, searchQuery]);

  const effectiveSelectedProjectId = useMemo(() => {
    if (selectedProjectId && projects.some((project) => project.id === selectedProjectId)) {
      return selectedProjectId;
    }

    return projects[0]?.id ?? '';
  }, [projects, selectedProjectId]);

  const selectedProject = useMemo(
    () => projects.find((project) => project.id === effectiveSelectedProjectId) ?? null,
    [effectiveSelectedProjectId, projects]
  );
  const selectedProjectFiles = useMemo(
    () => (effectiveSelectedProjectId ? filesByProject[effectiveSelectedProjectId] ?? [] : []),
    [effectiveSelectedProjectId, filesByProject]
  );
  const confirmProjectFileCount = confirmDialog ? filesByProject[confirmDialog.projectId]?.length : undefined;
  const projectWorkflowSteps: AdminWorkflowStep[] = [
    {
      label: 'Chọn',
      description: selectedProject ? selectedProject.name : 'Chọn hoặc tạo một mod',
      state: selectedProject || mode === 'create' ? 'done' : 'current',
    },
    {
      label: 'Nhập',
      description: selectedProjectFiles.length > 0 ? `${selectedProjectFiles.length} tệp nguồn` : 'Tải lên chuỗi nguồn',
      state: !selectedProject ? 'pending' : importing ? 'current' : selectedProjectFiles.length > 0 ? 'done' : 'current',
    },
    {
      label: 'Dịch',
      description: 'Xử lý các dòng trong Không gian dịch',
      state: selectedProjectFiles.length > 0 ? 'current' : 'pending',
    },
    {
      label: 'Bảo trì',
      description: 'Sửa metadata hoặc xóa phạm vi',
      state: selectedProject ? 'current' : 'pending',
    },
  ];
  const effectiveImportFileId = useMemo(
    () =>
      selectedExistingFileId && selectedProjectFiles.some((file) => file.id === selectedExistingFileId)
        ? selectedExistingFileId
        : '',
    [selectedExistingFileId, selectedProjectFiles]
  );

  const loadProjects = async () => {
    setLoading(true);
    setLoadFailed(false);

    try {
      const projectResponse = await fetch('/api/projects?kind=mod', { cache: 'no-store' });
      const projectPayload = await readJson<ProjectResponse>(projectResponse);
      if (!projectResponse.ok || !projectPayload.success || !projectPayload.data) {
        throw new Error(projectPayload.error?.message || 'Không tải được các dự án mod.');
      }

      const nextProjects = projectPayload.data;
      setProjects(nextProjects);

      const nextFiles: Record<string, ProjectFileItem[]> = {};
      await Promise.all(
        nextProjects.map(async (project) => {
          const response = await fetch(`/api/projects/${project.id}/files`, { cache: 'no-store' });
          const payload = await readJson<ProjectFilesResponse>(response);
          if (response.ok && payload.success && payload.data) {
            nextFiles[project.id] = payload.data; // a missing entry means "not known", not "no files"
          }
        })
      );
      const unknownCount = nextProjects.filter((project) => !nextFiles[project.id]).length;
      if (unknownCount > 0) {
        setMessage({ type: 'error', text: `Không tải được danh sách tệp của ${unknownCount} dự án. Tải lại trang để thử lại.` });
      }

      setFilesByProject(nextFiles);
      setSelectedProjectId((current) => {
        if (current && nextProjects.some((project) => project.id === current)) {
          return current;
        }
        return nextProjects[0]?.id ?? '';
      });
    } catch (error) {
      setLoadFailed(true);
      setMessage({
        type: 'error',
        text: getRequestErrorMessage(error, 'Không tải được các dự án mod.'),
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadProjects();
  }, []);

  const requestGeneratedIdentifiers = async () => {
    const modName = projectForm.name.trim();
    if (!modName) {
      return null;
    }

    setIdentifierRequestError(null);

    try {
      const response = await fetch('/api/projects/generate-identifiers', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          modName,
          author: projectForm.author || null,
        }),
      });
      const payload = await readJson<GenerateIdentifiersResponse>(response);

      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.error?.message || 'Không gợi ý được Mod ID và tiền tố mod.');
      }

      return payload.data;
    } catch (error) {
      setIdentifierRequestError(
        getRequestErrorMessage(error, 'Không gợi ý được Mod ID và tiền tố mod.')
      );
      return null;
    }
  };

  const handleCreateProjectSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!projectForm.name.trim()) {
      setMessage({
        type: 'error',
        text: 'Cần nhập tên mod trước khi tạo dự án.',
      });
      return;
    }

    setCreateSubmitPhase('idle');
    setMessage(null);
    setIdentifierRequestError(null);

    try {
      let nextKey = projectForm.key.trim();
      let nextNamespace = projectForm.namespace.trim();

      if (!nextKey || !nextNamespace) {
        setCreateSubmitPhase('generating');
        const generated = await requestGeneratedIdentifiers();

        if (!generated) {
          throw new Error('Không tạo được Mod ID và tiền tố mod không trùng lặp.');
        }

        nextKey = nextKey || generated.modId;
        nextNamespace = nextNamespace || generated.modPrefix;

        setProjectForm((current) => ({
          ...current,
          key: nextKey,
          namespace: nextNamespace,
        }));
      }

      setCreateSubmitPhase('creating');
      const response = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: nextKey,
          name: projectForm.name,
          kind: 'mod',
          namespace: nextNamespace || null,
          author: projectForm.author || null,
        }),
      });
      const payload = await readJson<CreateProjectResponse>(response);

      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.error?.message || 'Không tạo được dự án mod.');
      }

      setProjectForm({
        key: '',
        name: '',
        namespace: '',
        author: '',
      });
      setShowAdvancedSettings(false);
      setMode('browse');
      await loadProjects();
      setSelectedProjectId(payload.data.id);
      setMessage({
        type: 'success',
        text: `Đã tạo "${payload.data.name}". Giờ bạn có thể tải lên chuỗi nguồn cho dự án này.`,
      });
    } catch (error) {
      setMessage({
        type: 'error',
        text: getRequestErrorMessage(error, 'Không tạo được dự án mod.'),
      });
    } finally {
      setCreateSubmitPhase('idle');
    }
  };

  const handleImport = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!effectiveSelectedProjectId) {
      setMessage({
        type: 'error',
        text: 'Hãy chọn một dự án mod trước khi tải lên chuỗi nguồn.',
      });
      return;
    }

    const form = event.currentTarget;
    const fileInput = form.elements.namedItem('source-file') as HTMLInputElement | null;
    const file = fileInput?.files?.[0];

    if (!file) {
      setMessage({
        type: 'error',
        text: 'Hãy chọn tệp nguồn để nhập.',
      });
      return;
    }

    setImporting(true);
    setMessage(null);

    try {
      const body = new FormData();
      body.set('file', file);
      if (effectiveImportFileId) {
        body.set('fileId', effectiveImportFileId);
      }

      const response = await fetch(`/api/projects/${effectiveSelectedProjectId}/files/import`, {
        method: 'POST',
        body,
      });
      const payload = await readJson<ImportProjectFileResponse>(response);

      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.error?.message || 'Không nhập được chuỗi nguồn.');
      }

      await loadProjects();
      setSelectedProjectId(payload.data.file.projectId);
      setSelectedExistingFileId(payload.data.file.id);
      setMessage({
        type: 'success',
        text: payload.data.fileCreated
          ? `Đã nhập ${payload.data.projectedCount} chuỗi từ "${payload.data.file.title}" và tự tạo bản ghi tệp nguồn mới. Các chuỗi đã có trong Không gian dịch.`
          : `Đã nhập ${payload.data.projectedCount} chuỗi vào "${payload.data.file.title}". Các chuỗi đã có trong Không gian dịch.`,
      });
      form.reset();
    } catch (error) {
      setMessage({
        type: 'error',
        text: getRequestErrorMessage(error, 'Không nhập được chuỗi nguồn.'),
      });
    } finally {
      setImporting(false);
    }
  };

  // A ref, not state: a disabled button could not take the focus back when the dialog closes.
  const requestingDeleteRef = useRef(false);
  const requestDeleteProject = async (project: ProjectItem) => {
    if (requestingDeleteRef.current) return;
    requestingDeleteRef.current = true;
    setMessage(null);

    try {
      const response = await fetch(`/api/projects/${project.id}/delete-confirmation`, {
        method: 'POST',
        headers: { 'x-editor-id': 'admin@sims4.local' },
      });
      const payload = await readJson<DeleteConfirmationResponse>(response);
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.error?.message || 'Không đếm được số bản dịch sẽ xóa.');
      }

      setConfirmDialog({ projectId: project.id, projectName: project.name, ...payload.data });
    } catch (error) {
      setMessage({
        type: 'error',
        text: getRequestErrorMessage(error, 'Không đếm được số bản dịch sẽ xóa.'),
      });
    } finally {
      requestingDeleteRef.current = false;
    }
  };

  const handleDeleteProject = async () => {
    if (!confirmDialog) {
      return;
    }

    setDeletingProjectId(confirmDialog.projectId);
    setMessage(null);

    try {
      const response = await fetch(`/api/projects/${confirmDialog.projectId}`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'x-editor-id': 'admin@sims4.local',
        },
        body: JSON.stringify({ confirmationToken: confirmDialog.confirmationToken }),
      });
      const payload = await readJson<DeleteProjectResponse>(response);

      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(
          response.status === 409
            ? 'Chưa xóa gì: xác nhận đã hết hạn hoặc số bản dịch của dự án vừa thay đổi. Hãy đóng hộp thoại rồi bấm xóa lại.'
            : payload.error?.message || 'Không xóa được dự án mod.'
        );
      }

      setProjects((current) => current.filter((project) => project.id !== confirmDialog.projectId));
      setFilesByProject((current) => {
        const next = { ...current };
        delete next[confirmDialog.projectId];
        return next;
      });
      setSelectedProjectId((current) => (current === confirmDialog.projectId ? '' : current));
      setConfirmDialog(null);
      setMessage({
        type: 'success',
        text: `Đã xóa "${payload.data.projectName}" cùng ${payload.data.deletedFiles} tệp, ${payload.data.deletedSourceStrings} chuỗi nguồn và ${payload.data.deletedTranslations} bản dịch.`,
      });
    } catch (error) {
      setMessage({
        type: 'error',
        text: getRequestErrorMessage(error, 'Không xóa được dự án mod.'),
      });
    } finally {
      setDeletingProjectId(null);
    }
  };

  const openEditProject = (project: ProjectItem) => {
    setEditingProjectId(project.id);
    setEditForm({
      key: project.key,
      name: project.name,
      namespace: project.namespace ?? '',
      author: project.author ?? '',
    });
    setMessage(null);
  };

  const handleUpdateProject = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingProjectId || updatingProject) return;

    setMessage(null);
    setUpdatingProject(true);
    try {
      const response = await fetch(`/api/projects/${editingProjectId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'x-editor-id': 'admin@sims4.local',
        },
        body: JSON.stringify(editForm),
      });
      const payload = await readJson<UpdateProjectResponse>(response);
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.error?.message || 'Không cập nhật được dự án mod.');
      }

      setProjects((current) =>
        current.map((project) => (project.id === payload.data?.id ? payload.data : project))
      );
      setEditingProjectId(null);
      setMessage({
        type: 'success',
        text: `Đã cập nhật "${payload.data.name}".`,
      });
    } catch (error) {
      setMessage({
        type: 'error',
        text: getRequestErrorMessage(error, 'Không cập nhật được dự án mod.'),
      });
    } finally {
      setUpdatingProject(false);
    }
  };

  return (
    <AdminPageShell>
        <AdminToolbar
          eyebrow="Dự án"
          title="Quản lý bản dịch mod bên thứ ba"
          description="Tạo, sửa, nhập và bảo trì các dự án dịch mod mà không ảnh hưởng đến dữ liệu thuộc phạm vi dự án."
          searchSlot={
            <AdminSearchInput
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="Tìm mod theo tên, ID hoặc tác giả…"
            />
          }
          actionsSlot={
            <button
              type="button"
              onClick={() => {
                setMode('create');
                setMessage(null);
                setIdentifierRequestError(null);
              }}
              className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-badge-blue-border bg-badge-blue px-4 py-3 text-sm font-bold text-badge-blue-foreground transition-colors duration-200 hover:bg-badge-blue/20"
            >
              <Plus className="h-4 w-4" />
              Thêm mod mới
            </button>
          }
        />

        <p className="sr-only" role="status">{message?.text}</p>
        {message ? (
          <div
            className={cn(
              'rounded-2xl border px-4 py-3 text-sm',
              message.type === 'success'
                ? 'border-badge-emerald-border bg-badge-emerald text-badge-emerald-foreground'
                : 'border-badge-rose-border bg-badge-rose text-badge-rose-foreground'
            )}
          >
            {message.text}
          </div>
        ) : null}

        <AdminWorkflowSteps steps={projectWorkflowSteps} />

        <AdminInfoCallout title="Vòng đời dự án và phạm vi xóa" tone="slate" className="text-foreground/80">
          Mỗi dự án sở hữu các tệp mod đã nhập, chuỗi nguồn và bản dịch của dự án. Xóa dự án chỉ gỡ dữ liệu thuộc dự án đó, gồm cả thuật ngữ riêng của dự án; các dòng Từ điển chung, bộ nhớ ngữ nghĩa của phạm vi khác và thao tác chỉ mục vector của từ điển vẫn nằm ở trang riêng.
        </AdminInfoCallout>

        <WorkspaceConfirmDialog
          isOpen={Boolean(confirmDialog)}
          title="Xóa dự án mod này?"
          description={`Xóa ${confirmDialog?.projectName ?? 'dự án này'} sẽ gỡ vĩnh viễn ${confirmProjectFileCount === undefined ? 'mọi' : confirmProjectFileCount.toLocaleString('vi-VN')} tệp nguồn đã nhập, mọi chuỗi nguồn và ${(confirmDialog?.translationCount ?? 0).toLocaleString('vi-VN')} bản dịch thuộc dự án, kể cả bản đã duyệt hoặc đã sửa tay. Thuật ngữ riêng của dự án, các đề xuất dịch và các cảnh báo lint đã bỏ qua cũng bị xóa. Không thể hoàn tác.`}
          confirmLabel="Xóa dự án"
          confirming={deletingProjectId !== null}
          error={message?.type === 'error' ? message.text : null}
          tone="danger"
          onCancel={() => {
            if (!deletingProjectId) {
              setConfirmDialog(null);
            }
          }}
          onConfirm={() => void handleDeleteProject()}
        />

        {editingProjectId ? (
          <AdminFormDialog
            eyebrow="Sửa dự án"
            title="Cập nhật metadata của mod an toàn"
            error={message?.type === 'error' ? message.text : null}
            busy={updatingProject}
            onClose={() => setEditingProjectId(null)}
          >
            <form onSubmit={(event) => void handleUpdateProject(event)} className="space-y-4 px-5 py-5">
              <div className="grid gap-4 md:grid-cols-2">
                <label className="space-y-2">
                  <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Tên mod</span>
                  <input
                    value={editForm.name}
                    onChange={(event) => setEditForm((current) => ({ ...current, name: event.target.value }))}
                    className="min-h-12 w-full rounded-xl border border-border bg-secondary px-4 py-3 text-sm text-foreground"
                  />
                </label>
                <label className="space-y-2">
                  <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Người tạo / tác giả</span>
                  <input
                    value={editForm.author}
                    onChange={(event) => setEditForm((current) => ({ ...current, author: event.target.value }))}
                    className="min-h-12 w-full rounded-xl border border-border bg-secondary px-4 py-3 text-sm text-foreground"
                  />
                </label>
                <label className="space-y-2">
                  <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Mod ID</span>
                  <input
                    value={editForm.key}
                    onChange={(event) => setEditForm((current) => ({ ...current, key: event.target.value }))}
                    className="min-h-12 w-full rounded-xl border border-border bg-secondary px-4 py-3 font-mono text-sm text-foreground"
                  />
                </label>
                <label className="space-y-2">
                  <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Tiền tố mod</span>
                  <input
                    value={editForm.namespace}
                    onChange={(event) => setEditForm((current) => ({ ...current, namespace: event.target.value }))}
                    className="min-h-12 w-full rounded-xl border border-border bg-secondary px-4 py-3 font-mono text-sm text-foreground"
                  />
                </label>
              </div>
              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setEditingProjectId(null)}
                  disabled={updatingProject}
                  className="disabled:opacity-50 rounded-xl border border-border bg-secondary px-4 py-3 text-sm font-semibold text-foreground/70"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={updatingProject}
                  className="disabled:opacity-50 inline-flex min-h-12 items-center gap-2 rounded-xl border border-badge-emerald-border bg-badge-emerald px-5 py-3 text-sm font-bold text-badge-emerald-foreground"
                >
                  <PencilLine className="h-4 w-4" />
                  Lưu thay đổi
                </button>
              </div>
            </form>
          </AdminFormDialog>
        ) : null}

        <AppErrorBoundary
          title="Lỗi khi tải dự án"
          description="Phần quản lý dự án gặp lỗi hiển thị. Khung ứng dụng và menu điều hướng vẫn dùng được."
        >
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
          <aside aria-label="Danh sách dự án" className="rounded-2xl border border-border bg-card shadow-2xl shadow-foreground/5">
            <div className="border-b border-border px-5 py-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Mod của bạn</div>
                  <div className="mt-1 text-sm font-semibold text-foreground/80">
                    {projects.length} dự án
                  </div>
                </div>
                <div />
              </div>
            </div>

            <div className="max-h-[calc(100vh-16rem)] overflow-y-auto p-3">
              {loading ? (
                <div className="flex h-48 items-center justify-center text-sm text-muted-foreground">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Đang tải các dự án mod…
                </div>
              ) : loadFailed && projects.length === 0 ? (
                <div className="p-4">
                  <AdminLoadFailedState
                    title="Không tải được các dự án mod"
                    onRetry={() => {
                      setMessage(null);
                      void loadProjects();
                    }}
                  />
                </div>
              ) : filteredProjects.length === 0 ? (
                <div className="p-4">
                  <AdminEmptyState
                    icon={<FolderKanban className="h-8 w-8" />}
                    title={projects.length === 0 ? 'Chưa có mod nào' : 'Không có mod nào khớp'}
                    description={
                      projects.length === 0
                        ? 'Tạo dự án dịch mod đầu tiên để bắt đầu nhập chuỗi nguồn.'
                        : 'Hãy thử từ khóa khác hoặc xóa ô tìm kiếm.'
                    }
                  />
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredProjects.map((project) => {
                    const fileCount = filesByProject[project.id]?.length;
                    const isActive = mode === 'browse' && effectiveSelectedProjectId === project.id;

                    return (
                      <div
                        key={project.id}
                        className={cn(
                          'rounded-2xl border transition-all duration-200',
                          isActive
                            ? 'border-blue-400/50 bg-blue-500/15 shadow-lg shadow-blue-950/20'
                            : 'border-border bg-card hover:border-border hover:bg-secondary'
                        )}
                      >
                        <div className="flex items-start gap-2 p-2">
                          <button
                            type="button"
                            onClick={() => {
                              setMode('browse');
                              setSelectedProjectId(project.id);
                              setMessage(null);
                            }}
                            className="min-w-0 flex-1 rounded-xl px-2 py-2 text-left"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <div className="truncate text-sm font-bold text-foreground">{project.name}</div>
                                <div className="mt-1 wrap-anywhere font-mono text-xs text-muted-foreground">{project.key}</div>
                              </div>
                              {isActive ? (
                                <span className="rounded-full border border-badge-blue-border bg-badge-blue px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-badge-blue-foreground">
                                  Đã chọn
                                </span>
                              ) : null}
                            </div>

                            <div className="mt-3 flex flex-wrap items-center gap-2 wrap-anywhere text-xs text-muted-foreground">
                              {project.author ? (
                                <span className="rounded-full border border-border bg-secondary px-2.5 py-1">
                                  {project.author}
                                </span>
                              ) : null}
                              <span className="rounded-full border border-border bg-secondary px-2.5 py-1">
                                {fileCount === undefined ? 'Chưa rõ số' : fileCount} tệp nguồn
                              </span>
                            </div>
                          </button>

                          <div className="flex flex-col gap-2">
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                openEditProject(project);
                              }}
                              className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-border bg-secondary text-foreground/80 transition-all duration-200 hover:bg-accent"
                              aria-label={`Sửa ${project.name}`}
                              title="Sửa dự án"
                            >
                              <PencilLine className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                void requestDeleteProject(project);
                              }}
                              className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-badge-rose-border bg-badge-rose text-badge-rose-foreground transition-all duration-200 hover:bg-badge-rose/20"
                              aria-label={`Xóa ${project.name}`}
                              title="Xóa dự án"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </aside>

          <section className="rounded-2xl border border-border bg-card shadow-2xl shadow-foreground/5">
            {mode === 'create' ? (
              <form className="p-6" onSubmit={(event) => void handleCreateProjectSubmit(event)}>
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Bước 1</div>
                    <h2 className="mt-1 text-2xl font-black tracking-tight text-foreground">Tạo dự án mod mới</h2>
                    <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
                      Bắt đầu bằng việc đặt tên mod. Hệ thống sẽ tự gợi ý Mod ID và tiền tố mod không trùng lặp để bạn
                      không bị trùng với các dự án hiện có.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMode('browse')}
                      className="rounded-xl border border-border bg-background px-4 py-2 text-sm font-semibold text-foreground/80 transition-all duration-200 hover:border-ring/30 hover:bg-secondary"
                  >
                    Quay lại danh sách mod
                  </button>
                </div>

                <div className="mt-6 grid gap-4 md:grid-cols-2">
                  <label className="space-y-2">
                    <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Tên mod</span>
                    <input
                      value={projectForm.name}
                      onChange={(event) =>
                        setProjectForm((current) => ({ ...current, name: event.target.value }))
                      }
                      placeholder="Basemental Drugs"
                      className="min-h-12 w-full rounded-xl border border-border bg-background px-4 py-3 text-sm text-foreground outline-none transition-all duration-200 focus:border-blue-500/40 focus:ring-2 focus:ring-blue-500/15"
                    />
                  </label>

                  <label className="space-y-2">
                    <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Người tạo / tác giả</span>
                    <input
                      value={projectForm.author}
                      onChange={(event) =>
                        setProjectForm((current) => ({ ...current, author: event.target.value }))
                      }
                      placeholder="Basemental"
                      className="min-h-12 w-full rounded-xl border border-border bg-background px-4 py-3 text-sm text-foreground outline-none transition-all duration-200 focus:border-blue-500/40 focus:ring-2 focus:ring-blue-500/15"
                    />
                  </label>
                </div>

                <div className="mt-6 rounded-2xl border border-border bg-background/70 p-5">
                  <button
                    type="button"
                    onClick={() => setShowAdvancedSettings((current) => !current)}
                    className="flex w-full items-center justify-between gap-3 rounded-xl border border-border bg-secondary/70 px-4 py-3 text-left transition-all duration-200 hover:border-border"
                  >
                    <div>
                      <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">
                        ⚙️ Cài đặt nâng cao
                      </div>
                      <div className="mt-1 text-sm font-semibold text-foreground/80">Phạm vi bộ nhớ dịch</div>
                    </div>
                    <ChevronDown
                      className={cn(
                        'h-4 w-4 text-muted-foreground transition-transform duration-200',
                        showAdvancedSettings && 'rotate-180'
                      )}
                    />
                  </button>

                  {showAdvancedSettings ? (
                    <div className="mt-4 space-y-4">
                      <label className="block space-y-2">
                        <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Mod ID</span>
                        <input
                          value={projectForm.key}
                          onChange={(event) =>
                            setProjectForm((current) => ({ ...current, key: event.target.value }))
                          }
                          placeholder="basemental_drugs"
                          className="min-h-12 w-full rounded-xl border border-border bg-background px-4 py-3 font-mono text-sm text-foreground outline-none transition-all duration-200 focus:border-blue-500/40 focus:ring-2 focus:ring-blue-500/15"
                        />
                      </label>

                      <label className="block space-y-2">
                        <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                          Tiền tố mod / namespace
                        </span>
                        <input
                          value={projectForm.namespace}
                          onChange={(event) =>
                            setProjectForm((current) => ({ ...current, namespace: event.target.value }))
                          }
                          placeholder="BASEMENTAL"
                          className="min-h-12 w-full rounded-xl border border-border bg-background px-4 py-3 font-mono text-sm text-foreground outline-none transition-all duration-200 focus:border-blue-500/40 focus:ring-2 focus:ring-blue-500/15"
                        />
                      </label>

                      <div className="text-xs text-muted-foreground">
                        Để trống để AI tự tạo.
                      </div>
                    </div>
                  ) : null}

                  {identifierRequestError ? (
                    <div className="mt-3 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-800">
                      {identifierRequestError}
                    </div>
                  ) : null}
                </div>

                <div className="mt-6 flex items-center justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setMode('browse')}
                    className="rounded-xl border border-border bg-background px-4 py-3 text-sm font-semibold text-foreground/70 transition-all duration-200 hover:border-ring/30 hover:text-foreground"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={createSubmitPhase !== 'idle'}
                    className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-blue-500/30 bg-blue-500/15 px-5 py-3 text-sm font-bold text-blue-700 transition-all duration-200 hover:-translate-y-0.5 hover:bg-blue-500/20 disabled:opacity-50"
                  >
                    {createSubmitPhase !== 'idle' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Plus className="h-4 w-4" />
                    )}
                    {createSubmitPhase === 'generating'
                      ? 'Đang tạo và lưu…'
                      : createSubmitPhase === 'creating'
                        ? 'Đang lưu…'
                        : 'Tạo dự án mod'}
                  </button>
                </div>
              </form>
            ) : !selectedProject ? (
              <div className="flex min-h-[560px] flex-col items-center justify-center gap-4 px-6 text-center">
                <FolderKanban className="h-12 w-12 text-foreground/70" />
                <div className="text-2xl font-black tracking-tight text-foreground">Chọn một mod để tiếp tục</div>
                <p className="max-w-xl text-sm leading-relaxed text-muted-foreground">
                  Chọn một mod có sẵn ở bên trái hoặc tạo mod mới. Khi đã chọn mod, bạn có thể tải lên
                  tệp nguồn và đưa các chuỗi của nó vào Không gian dịch.
                </p>
                <button
                  type="button"
                  onClick={() => setMode('create')}
                  className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-badge-blue-border bg-badge-blue px-5 py-3 text-sm font-bold text-badge-blue-foreground transition-all duration-200 hover:-translate-y-0.5 hover:bg-badge-blue/20"
                >
                  <Plus className="h-4 w-4" />
                  Thêm mod mới
                </button>
              </div>
            ) : (
              <div className="p-6">
                <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
                  <div className="space-y-6">
                    <div className="rounded-2xl border border-border bg-background/70 p-5">
                      <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Bước 1</div>
                      <h2 className="mt-1 wrap-anywhere text-2xl font-black tracking-tight text-foreground">{selectedProject.name}</h2>
                      <div className="mt-4 flex flex-wrap items-center gap-2 wrap-anywhere text-xs text-muted-foreground">
                        <span className="rounded-full border border-border bg-secondary px-2.5 py-1 font-mono">
                          Mod ID: {selectedProject.key}
                        </span>
                        {selectedProject.namespace ? (
                          <span className="rounded-full border border-border bg-secondary px-2.5 py-1">
                            Namespace: {selectedProject.namespace}
                          </span>
                        ) : null}
                        {selectedProject.author ? (
                          <span className="rounded-full border border-border bg-secondary px-2.5 py-1">
                            Tác giả: {selectedProject.author}
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
                        Đây là dự án mod đang chọn. Tải lên tệp nguồn mới bên dưới, hoặc chọn một tệp đã nhập
                        nếu bạn muốn thay thế/cập nhật chuỗi nguồn của tệp đó.
                      </p>
                    </div>

                    <div className="rounded-2xl border border-border bg-background/70 p-5">
                      <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Bước 2</div>
                      <h3 className="mt-1 text-xl font-black tracking-tight text-foreground">Tải lên chuỗi nguồn</h3>
                      <p className="mt-2 text-sm text-muted-foreground">
                        Tải lên tệp JSON, CSV hoặc Excel. Nếu bạn để ô chọn bên dưới ở “Tự tạo tệp nguồn
                        mới”, hệ thống sẽ tự tạo bản ghi tệp nội bộ cho bạn theo tên
                        của tệp đã tải lên.
                      </p>

                      <form onSubmit={handleImport} className="mt-5 space-y-4">
                        <label className="space-y-2">
                          <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                            Đích nhập
                          </span>
                          <select
                            value={effectiveImportFileId}
                            onChange={(event) => setSelectedExistingFileId(event.target.value)}
                            className="min-h-12 w-full rounded-xl border border-border bg-background px-4 py-3 text-sm text-foreground outline-none transition-all duration-200 focus:border-blue-500/40 focus:ring-2 focus:ring-blue-500/15"
                          >
                            <option value="">Tự tạo tệp nguồn mới</option>
                            {selectedProjectFiles.map((file) => (
                              <option key={file.id} value={file.id}>
                                Nhập vào tệp có sẵn: {file.title}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="flex min-h-[148px] cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-border bg-secondary/60 px-6 py-8 text-center transition-all duration-200 hover:border-blue-500/35 hover:bg-blue-500/5">
                          <UploadCloud className="h-8 w-8 text-muted-foreground" />
                          <span className="mt-3 text-base font-bold text-foreground">Chọn tệp nguồn</span>
                          <span className="mt-2 text-sm text-muted-foreground">
                          Hỗ trợ JSON, CSV và XLSX.
                          </span>
                          <input
                            name="source-file"
                            type="file"
                            accept=".json,.csv,.xlsx"
                            className="mt-4 block text-sm text-foreground/70"
                          />
                        </label>

                        <div className="flex justify-end">
                          <button
                            type="submit"
                            disabled={importing}
                            className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-badge-emerald-border bg-badge-emerald px-5 py-3 text-sm font-bold text-badge-emerald-foreground transition-all duration-200 hover:-translate-y-0.5 hover:bg-badge-emerald/20 disabled:opacity-50"
                          >
                            {importing ? <Loader2 className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />}
                            {importing ? 'Đang nhập chuỗi…' : 'Nhập vào Không gian dịch'}
                          </button>
                        </div>
                      </form>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-border bg-background/70 p-5">
                    <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Tệp nguồn đã nhập</div>
                    <div className="mt-1 text-sm font-semibold text-foreground/80">
                      {selectedProjectFiles.length} tệp
                    </div>

                    <div className="mt-4 space-y-3">
                      {selectedProjectFiles.length === 0 ? (
                        <div className="rounded-2xl border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">
                          Mod này chưa có tệp nguồn nào được nhập.
                        </div>
                      ) : (
                        selectedProjectFiles.map((file) => (
                          <div
                            key={file.id}
                            className="rounded-2xl border border-border bg-secondary/70 p-4 transition-all duration-200 hover:border-border"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div>
                                <div className="font-semibold text-foreground">{file.title}</div>
                                <div className="mt-1 text-xs text-muted-foreground">{formatImportedAt(file.importedAt)}</div>
                              </div>
                              {effectiveImportFileId === file.id ? (
                                <span className="rounded-full border border-badge-blue-border bg-badge-blue px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-badge-blue-foreground">
                                  Đã chọn
                                </span>
                              ) : null}
                            </div>

                            <div className="mt-3 flex flex-wrap gap-2 text-xs text-muted-foreground">
                              <span className="rounded-full border border-border bg-background px-2.5 py-1">
                                {formatFileFormat(file.sourceFormat)}
                              </span>
                              <span className="rounded-full border border-border bg-background px-2.5 py-1">
                                {file.sourceScopeKind === 'mod_file' ? 'Tệp nguồn của mod' : file.sourceScopeKind}
                              </span>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </section>
        </div>
        </AppErrorBoundary>
    </AdminPageShell>
  );
}
