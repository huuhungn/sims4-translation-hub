'use client';

import { useEffect, useMemo, useState } from 'react';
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
import { AdminInfoCallout } from '@/components/admin/AdminInfoCallout';
import { AdminPageShell } from '@/components/admin/AdminPageShell';
import { AdminSearchInput } from '@/components/admin/AdminSearchInput';
import { AdminToolbar } from '@/components/admin/AdminToolbar';
import { AdminWorkflowSteps, type AdminWorkflowStep } from '@/components/admin/AdminWorkflowSteps';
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

type UpdateProjectResponse = {
  success: boolean;
  data?: ProjectItem;
  error?: { message?: string };
};

type ConfirmState =
  | {
      projectId: string;
      projectName: string;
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
      return 'Package Export';
  }
}

function formatImportedAt(value: string | null): string {
  if (!value) {
    return 'Imported date unavailable';
  }

  return new Date(value).toLocaleString();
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
  const confirmProjectFileCount = confirmDialog ? filesByProject[confirmDialog.projectId]?.length ?? 0 : 0;
  const projectWorkflowSteps: AdminWorkflowStep[] = [
    {
      label: 'Select',
      description: selectedProject ? selectedProject.name : 'Choose or create a mod',
      state: selectedProject || mode === 'create' ? 'done' : 'current',
    },
    {
      label: 'Import',
      description: selectedProjectFiles.length > 0 ? `${selectedProjectFiles.length} source file${selectedProjectFiles.length === 1 ? '' : 's'}` : 'Upload source strings',
      state: !selectedProject ? 'pending' : importing ? 'current' : selectedProjectFiles.length > 0 ? 'done' : 'current',
    },
    {
      label: 'Translate',
      description: 'Work rows in Workspace',
      state: selectedProjectFiles.length > 0 ? 'current' : 'pending',
    },
    {
      label: 'Maintain',
      description: 'Edit metadata or delete scope',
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

    try {
      const projectResponse = await fetch('/api/projects?kind=mod', { cache: 'no-store' });
      const projectPayload = (await projectResponse.json()) as ProjectResponse;
      if (!projectResponse.ok || !projectPayload.success || !projectPayload.data) {
        throw new Error(projectPayload.error?.message || 'Failed to load mod projects.');
      }

      const nextProjects = projectPayload.data;
      setProjects(nextProjects);

      const nextFiles: Record<string, ProjectFileItem[]> = {};
      await Promise.all(
        nextProjects.map(async (project) => {
          const response = await fetch(`/api/projects/${project.id}/files`, { cache: 'no-store' });
          const payload = (await response.json()) as ProjectFilesResponse;
          nextFiles[project.id] = payload.success && payload.data ? payload.data : [];
        })
      );

      setFilesByProject(nextFiles);
      setSelectedProjectId((current) => {
        if (current && nextProjects.some((project) => project.id === current)) {
          return current;
        }
        return nextProjects[0]?.id ?? '';
      });
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to load mod projects.',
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
      const payload = (await response.json()) as GenerateIdentifiersResponse;

      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.error?.message || 'Failed to suggest a Mod ID and Mod Prefix.');
      }

      return payload.data;
    } catch (error) {
      setIdentifierRequestError(
        error instanceof Error ? error.message : 'Failed to suggest a Mod ID and Mod Prefix.'
      );
      return null;
    }
  };

  const handleCreateProjectSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!projectForm.name.trim()) {
      setMessage({
        type: 'error',
        text: 'Mod Name is required before creating a project.',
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
          throw new Error('Failed to generate a unique Mod ID and Mod Prefix.');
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
      const payload = (await response.json()) as CreateProjectResponse;

      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.error?.message || 'Failed to create the mod project.');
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
        text: `Created "${payload.data.name}". You can upload source strings for it now.`,
      });
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to create the mod project.',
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
        text: 'Choose a mod project before uploading source strings.',
      });
      return;
    }

    const form = event.currentTarget;
    const fileInput = form.elements.namedItem('source-file') as HTMLInputElement | null;
    const file = fileInput?.files?.[0];

    if (!file) {
      setMessage({
        type: 'error',
        text: 'Choose a source file to import.',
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
      const payload = (await response.json()) as ImportProjectFileResponse;

      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.error?.message || 'Failed to import source strings.');
      }

      await loadProjects();
      setSelectedProjectId(payload.data.file.projectId);
      setSelectedExistingFileId(payload.data.file.id);
      setMessage({
        type: 'success',
        text: payload.data.fileCreated
          ? `Imported ${payload.data.projectedCount} strings from "${payload.data.file.title}" and created a new source file record automatically. The strings are now available in Workspace.`
          : `Imported ${payload.data.projectedCount} strings into "${payload.data.file.title}". The strings are now available in Workspace.`,
      });
      form.reset();
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to import source strings.',
      });
    } finally {
      setImporting(false);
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
          'x-editor-id': 'admin@sims4.local',
        },
      });
      const payload = (await response.json()) as DeleteProjectResponse;

      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.error?.message || 'Failed to delete the mod project.');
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
        text: `Deleted "${payload.data.projectName}" and removed ${payload.data.deletedFiles} files, ${payload.data.deletedSourceStrings} source strings, and ${payload.data.deletedTranslations} translations.`,
      });
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to delete the mod project.',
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
    if (!editingProjectId) return;

    setMessage(null);
    try {
      const response = await fetch(`/api/projects/${editingProjectId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'x-editor-id': 'admin@sims4.local',
        },
        body: JSON.stringify(editForm),
      });
      const payload = (await response.json()) as UpdateProjectResponse;
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.error?.message || 'Failed to update the mod project.');
      }

      setProjects((current) =>
        current.map((project) => (project.id === payload.data?.id ? payload.data : project))
      );
      setEditingProjectId(null);
      setMessage({
        type: 'success',
        text: `Updated "${payload.data.name}".`,
      });
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to update the mod project.',
      });
    }
  };

  return (
    <AdminPageShell>
        <AdminToolbar
          eyebrow="Projects"
          title="Manage Third-Party Mod Translations"
          description="Create, edit, import, and maintain mod translation projects without disturbing project-scoped relations."
          searchSlot={
            <AdminSearchInput
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="Search mods by name, ID, or creator..."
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
              Add New Mod
            </button>
          }
        />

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

        <AdminInfoCallout title="Project lifecycle and delete scope" tone="slate">
          Projects own imported mod files, source strings, and project translations. Deleting a project removes only that project-owned data; global Dictionary Explorer rows, glossary terms, semantic memory from other scopes, and dictionary vector index operations remain on their own pages.
        </AdminInfoCallout>

        <WorkspaceConfirmDialog
          isOpen={Boolean(confirmDialog)}
          title="Delete this mod project?"
          description={`Deleting ${confirmDialog?.projectName ?? 'this project'} will permanently remove ${confirmProjectFileCount.toLocaleString()} imported source file${confirmProjectFileCount === 1 ? '' : 's'}, plus all source strings and translations owned by the project. This cannot be undone.`}
          confirmLabel="Delete Project"
          confirming={deletingProjectId !== null}
          tone="danger"
          onCancel={() => {
            if (!deletingProjectId) {
              setConfirmDialog(null);
            }
          }}
          onConfirm={() => void handleDeleteProject()}
        />

        {editingProjectId ? (
          <div className="fixed inset-0 z-40 flex items-center justify-center bg-foreground/45 px-4">
            <div className="w-full max-w-2xl rounded-2xl border border-border bg-background shadow-2xl shadow-foreground/10">
              <div className="border-b border-border px-5 py-4">
                <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Edit Project</div>
                <div className="mt-1 text-lg font-bold text-foreground">Update mod metadata safely</div>
              </div>
              <form onSubmit={(event) => void handleUpdateProject(event)} className="space-y-4 px-5 py-5">
                <div className="grid gap-4 md:grid-cols-2">
                  <label className="space-y-2">
                    <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Mod Name</span>
                    <input
                      value={editForm.name}
                      onChange={(event) => setEditForm((current) => ({ ...current, name: event.target.value }))}
                      className="min-h-12 w-full rounded-xl border border-border bg-secondary px-4 py-3 text-sm text-foreground"
                    />
                  </label>
                  <label className="space-y-2">
                    <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Creator / Author</span>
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
                    <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Mod Prefix</span>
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
                    className="rounded-xl border border-border bg-secondary px-4 py-3 text-sm font-semibold text-foreground/70"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-badge-emerald-border bg-badge-emerald px-5 py-3 text-sm font-bold text-badge-emerald-foreground"
                  >
                    <PencilLine className="h-4 w-4" />
                    Save Changes
                  </button>
                </div>
              </form>
            </div>
          </div>
        ) : null}

        <AppErrorBoundary
          title="Error loading projects"
          description="This project manager section hit a rendering error. The app shell and navigation should remain usable."
        >
        <div className="grid gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
          <aside className="rounded-2xl border border-border bg-card shadow-2xl shadow-foreground/5">
            <div className="border-b border-border px-5 py-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Your Mods</div>
                  <div className="mt-1 text-sm font-semibold text-foreground/80">
                    {projects.length} {projects.length === 1 ? 'project' : 'projects'}
                  </div>
                </div>
                <div />
              </div>
            </div>

            <div className="max-h-[calc(100vh-16rem)] overflow-y-auto p-3">
              {loading ? (
                <div className="flex h-48 items-center justify-center text-sm text-muted-foreground">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Loading your mod projects...
                </div>
              ) : filteredProjects.length === 0 ? (
                <div className="p-4">
                  <AdminEmptyState
                    icon={<FolderKanban className="h-8 w-8" />}
                    title={projects.length === 0 ? 'No mods yet' : 'No matching mods'}
                    description={
                      projects.length === 0
                        ? 'Create your first Mod Translation project to start importing source strings.'
                        : 'Try a different search term or clear the search box.'
                    }
                  />
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredProjects.map((project) => {
                    const fileCount = filesByProject[project.id]?.length ?? 0;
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
                                <div className="mt-1 font-mono text-xs text-muted-foreground">{project.key}</div>
                              </div>
                              {isActive ? (
                                <span className="rounded-full border border-badge-blue-border bg-badge-blue px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-badge-blue-foreground">
                                  Selected
                                </span>
                              ) : null}
                            </div>

                            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                              {project.author ? (
                                <span className="rounded-full border border-border bg-secondary px-2.5 py-1">
                                  {project.author}
                                </span>
                              ) : null}
                              <span className="rounded-full border border-border bg-secondary px-2.5 py-1">
                                {fileCount} {fileCount === 1 ? 'source file' : 'source files'}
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
                              aria-label={`Edit ${project.name}`}
                              title="Edit project"
                            >
                              <PencilLine className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                setConfirmDialog({
                                  projectId: project.id,
                                  projectName: project.name,
                                });
                              }}
                              className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-badge-rose-border bg-badge-rose text-badge-rose-foreground transition-all duration-200 hover:bg-badge-rose/20"
                              aria-label={`Delete ${project.name}`}
                              title="Delete project"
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
                    <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Step 1</div>
                    <h2 className="mt-1 text-2xl font-black tracking-tight text-foreground">Create a New Mod Project</h2>
                    <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
                      Start by naming the mod. We&apos;ll automatically suggest a unique Mod ID and Mod Prefix so you
                      don&apos;t collide with existing projects.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMode('browse')}
                      className="rounded-xl border border-border bg-background px-4 py-2 text-sm font-semibold text-foreground/80 transition-all duration-200 hover:border-ring/30 hover:bg-secondary"
                  >
                    Back to Mods
                  </button>
                </div>

                <div className="mt-6 grid gap-4 md:grid-cols-2">
                  <label className="space-y-2">
                    <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Mod Name</span>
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
                    <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Creator / Author</span>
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
                        ⚙️ Advanced Settings
                      </div>
                      <div className="mt-1 text-sm font-semibold text-foreground/80">Translation Memory Scoping</div>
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
                          Mod Prefix / Namespace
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
                        Leave these blank to let AI auto-generate them.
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
                    Cancel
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
                      ? 'Generating & Saving...'
                      : createSubmitPhase === 'creating'
                        ? 'Saving...'
                        : 'Create Mod Project'}
                  </button>
                </div>
              </form>
            ) : !selectedProject ? (
              <div className="flex min-h-[560px] flex-col items-center justify-center gap-4 px-6 text-center">
                <FolderKanban className="h-12 w-12 text-foreground/70" />
                <div className="text-2xl font-black tracking-tight text-foreground">Select a Mod to Continue</div>
                <p className="max-w-xl text-sm leading-relaxed text-muted-foreground">
                  Choose an existing mod from the left, or create a new one. Once a mod is selected, you can upload a
                  source file and send its strings into the translation Workspace.
                </p>
                <button
                  type="button"
                  onClick={() => setMode('create')}
                  className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-badge-blue-border bg-badge-blue px-5 py-3 text-sm font-bold text-badge-blue-foreground transition-all duration-200 hover:-translate-y-0.5 hover:bg-badge-blue/20"
                >
                  <Plus className="h-4 w-4" />
                  Add New Mod
                </button>
              </div>
            ) : (
              <div className="p-6">
                <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
                  <div className="space-y-6">
                    <div className="rounded-2xl border border-border bg-background/70 p-5">
                      <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Step 1</div>
                      <h2 className="mt-1 text-2xl font-black tracking-tight text-foreground">{selectedProject.name}</h2>
                      <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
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
                            Creator: {selectedProject.author}
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
                        This is the active mod project. Upload a new source file below, or choose an existing imported
                        file if you want to replace/update its source strings.
                      </p>
                    </div>

                    <div className="rounded-2xl border border-border bg-background/70 p-5">
                      <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Step 2</div>
                      <h3 className="mt-1 text-xl font-black tracking-tight text-foreground">Upload Source Strings</h3>
                      <p className="mt-2 text-sm text-muted-foreground">
                        Upload a JSON, CSV, or Excel file. If you leave the selector below on “Create a new imported
                        source file”, we’ll automatically create the internal file record for you using the uploaded
                        file’s name.
                      </p>

                      <form onSubmit={handleImport} className="mt-5 space-y-4">
                        <label className="space-y-2">
                          <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                            Import Target
                          </span>
                          <select
                            value={effectiveImportFileId}
                            onChange={(event) => setSelectedExistingFileId(event.target.value)}
                            className="min-h-12 w-full rounded-xl border border-border bg-background px-4 py-3 text-sm text-foreground outline-none transition-all duration-200 focus:border-blue-500/40 focus:ring-2 focus:ring-blue-500/15"
                          >
                            <option value="">Create a new imported source file automatically</option>
                            {selectedProjectFiles.map((file) => (
                              <option key={file.id} value={file.id}>
                                Import into existing file: {file.title}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="flex min-h-[148px] cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-border bg-secondary/60 px-6 py-8 text-center transition-all duration-200 hover:border-blue-500/35 hover:bg-blue-500/5">
                          <UploadCloud className="h-8 w-8 text-muted-foreground" />
                          <span className="mt-3 text-base font-bold text-foreground">Choose a source file</span>
                          <span className="mt-2 text-sm text-muted-foreground">
                          JSON, CSV, and XLSX are supported.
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
                            {importing ? 'Importing Strings...' : 'Import Into Workspace'}
                          </button>
                        </div>
                      </form>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-border bg-background/70 p-5">
                    <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Imported Source Files</div>
                    <div className="mt-1 text-sm font-semibold text-foreground/80">
                      {selectedProjectFiles.length} {selectedProjectFiles.length === 1 ? 'file' : 'files'}
                    </div>

                    <div className="mt-4 space-y-3">
                      {selectedProjectFiles.length === 0 ? (
                        <div className="rounded-2xl border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">
                          No source files have been imported for this mod yet.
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
                                  Selected
                                </span>
                              ) : null}
                            </div>

                            <div className="mt-3 flex flex-wrap gap-2 text-xs text-muted-foreground">
                              <span className="rounded-full border border-border bg-background px-2.5 py-1">
                                {formatFileFormat(file.sourceFormat)}
                              </span>
                              <span className="rounded-full border border-border bg-background px-2.5 py-1">
                                {file.sourceScopeKind === 'mod_file' ? 'Mod Source File' : file.sourceScopeKind}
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
