import { and, asc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { projectFiles, projects } from '@/db/schema';
import { DatabaseError, NotFoundError } from '@/lib/errors';
import { ensureDefaultWorkspaceAssignment } from '@/services/project.service';
import type { ResolvedWorkspaceScope } from '@/types';

export type WorkspaceAssignment = ResolvedWorkspaceScope;

export async function resolveWorkspaceAssignment(input: {
  projectId?: string;
  fileId?: string;
} = {}): Promise<WorkspaceAssignment> {
  if (!input.fileId && !input.projectId) {
    return ensureDefaultWorkspaceAssignment();
  }

  try {
    const [assignment] = await db
      .select({
        workspaceKind: projects.kind,
        projectId: projectFiles.projectId,
        projectKey: projects.key,
        projectName: projects.name,
        fileId: projectFiles.id,
        fileSlug: projectFiles.slug,
        fileTitle: projectFiles.title,
        sourceScopeKind: projectFiles.sourceScopeKind,
        sourceScopeKey: projectFiles.sourceScopeKey,
        sourceLabel: projectFiles.title,
      })
      .from(projectFiles)
      .innerJoin(projects, eq(projectFiles.projectId, projects.id))
      .where(
        and(
          input.fileId ? eq(projectFiles.id, input.fileId) : undefined,
          input.projectId ? eq(projectFiles.projectId, input.projectId) : undefined
        )
      )
      .orderBy(asc(projectFiles.title))
      .limit(1);

    if (!assignment) {
      throw new NotFoundError('Workspace scope', input.fileId ?? input.projectId ?? 'default');
    }

    return assignment;
  } catch (error) {
    if (error instanceof NotFoundError) {
      throw error;
    }

    throw new DatabaseError(
      `Failed to resolve workspace assignment for file '${input.fileId ?? 'default'}'`,
      error
    );
  }
}
