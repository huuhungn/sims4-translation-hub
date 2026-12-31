import { and, asc, count, eq, inArray, ne, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { auditLog, lot51StringSources, projectFiles, projectSourceStrings, projects, translations, translationVersions } from '@/db/schema';
import { DatabaseError, NotFoundError, ValidationError } from '@/lib/errors';
import type {
  ProjectKind,
  ProjectSourceFormat,
  ResolvedWorkspaceScope,
  SourceScopeKind,
} from '@/types';
import {
  DEFAULT_LOCALE_NAME,
  DEFAULT_PACK_TAG,
  getLocaleQueryValues,
  getPackDisplayName,
  normalizePackTag,
  WORKSPACE_TARGET_LOCALE,
} from '@/lib/sims-reference';
import { invokeConfiguredChatTextWithSlot } from './ollama.service';
import { archiveLockedTranslations, lockTranslationsForDelete, translationIdIn } from './translation-archive.service';
import {
  bulkDeleteRowSet,
  ConfirmationRequiredError,
  createBulkDeleteConfirmationToken,
  readBulkDeleteConfirmationToken,
} from './workspace/bulk-delete-confirmation';

export const DEFAULT_PROJECT_KEY = 'sims4-core';
const DEFAULT_PROJECT_NAME = 'The Sims 4 Core';
const DEFAULT_FILE_SLUG = 'base-game';
const DEFAULT_FILE_TITLE = 'Base Game Strings';

export type DefaultWorkspaceAssignment = ResolvedWorkspaceScope;

export interface ProjectListItem {
  id: string;
  key: string;
  name: string;
  kind: ProjectKind;
  namespace: string | null;
  author: string | null;
  upstreamUrl: string | null;
  description: string | null;
  sourceLocale: string;
  targetLocale: string;
  isArchived: boolean;
}

export interface ProjectFileListItem {
  id: string;
  projectId: string;
  slug: string;
  title: string;
  sourceFormat: ProjectSourceFormat;
  sourceScopeKind: SourceScopeKind;
  sourceScopeKey: string;
  checksum: string | null;
  importedAt: Date | null;
}

export interface ProjectIdentifierPair {
  modId: string;
  modPrefix: string;
  usedFallback: boolean;
}

export interface ProjectDeletionSummary {
  projectId: string;
  projectName: string;
  deletedFiles: number;
  deletedSourceStrings: number;
  deletedTranslations: number;
}

export interface UpdateProjectInput {
  name: string;
  author?: string | null;
  key: string;
  namespace?: string | null;
  updatedBy: string;
}

function stripExtension(filename: string): string {
  const trimmed = filename.trim();
  const lastDot = trimmed.lastIndexOf('.');
  if (lastDot <= 0) {
    return trimmed;
  }
  return trimmed.slice(0, lastDot);
}

function humanizeFilenameBase(value: string): string {
  return value
    .trim()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeSlug(value: string): string {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  if (!normalized) {
    throw new ValidationError('Slug cannot be empty.');
  }

  return normalized;
}

function sanitizeProjectKey(value: string): string {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  if (!normalized) {
    throw new ValidationError('Project key cannot be empty.');
  }

  return normalized;
}

function sanitizeNamespace(value: string): string {
  return value
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function slugifyModName(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/['"`]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_');
}

function stripMarkdownCodeFences(value: string): string {
  const withoutFences = value
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const firstBrace = withoutFences.indexOf('{');
  const lastBrace = withoutFences.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return withoutFences.slice(firstBrace, lastBrace + 1);
  }

  return withoutFences;
}

function buildFallbackModId(modName: string): string {
  return slugifyModName(modName) || 'mod_project';
}

function buildFallbackModPrefix(modName: string, author?: string | null): string {
  const joined = `${modName} ${author ?? ''}`.trim();
  const alnum = joined.replace(/[^a-zA-Z0-9]+/g, '').toUpperCase();
  return alnum.slice(0, 4) || 'MODX';
}

function makeDeterministicHash(input: string): string {
  let hash = 0;
  for (let index = 0; index < input.length; index += 1) {
    hash = (hash * 31 + input.charCodeAt(index)) >>> 0;
  }
  return hash.toString(16).slice(0, 4).toUpperCase();
}

function ensureUniqueModId(base: string, author: string | null | undefined, taken: Set<string>): string {
  const normalizedBase = buildFallbackModId(base);
  if (!taken.has(normalizedBase)) {
    return normalizedBase;
  }

  const authorSlug = slugifyModName(author ?? '');
  const authorSuffix = authorSlug ? authorSlug.split('_')[0] : '';
  const deterministicCandidates = [
    authorSuffix ? `${normalizedBase}_${authorSuffix}` : null,
    authorSuffix ? `${normalizedBase}_${authorSuffix}_2` : null,
  ].filter((value): value is string => Boolean(value));

  for (const candidate of deterministicCandidates) {
    if (!taken.has(candidate)) {
      return candidate;
    }
  }

  const hashSuffix = makeDeterministicHash(`${normalizedBase}:${author ?? ''}`).toLowerCase();
  let candidate = `${normalizedBase}_${hashSuffix}`;
  let increment = 2;

  while (taken.has(candidate)) {
    candidate = `${normalizedBase}_${hashSuffix}_${increment}`;
    increment += 1;
  }

  return candidate;
}

function ensureUniqueModPrefix(base: string, author: string | null | undefined, taken: Set<string>): string {
  const normalizedBase = sanitizeNamespace(base) || buildFallbackModPrefix(base, author);
  if (!taken.has(normalizedBase)) {
    return normalizedBase;
  }

  const authorToken = sanitizeNamespace(author ?? '').slice(0, 2);
  const deterministicCandidates = [
    authorToken ? `${normalizedBase}_${authorToken}` : null,
    authorToken ? `${normalizedBase}_${authorToken}2` : null,
  ].filter((value): value is string => Boolean(value));

  for (const candidate of deterministicCandidates) {
    if (!taken.has(candidate)) {
      return candidate;
    }
  }

  const hashSuffix = makeDeterministicHash(`${normalizedBase}:${author ?? ''}`);
  let candidate = `${normalizedBase}_${hashSuffix}`;
  let increment = 2;

  while (taken.has(candidate)) {
    candidate = `${normalizedBase}_${hashSuffix}${increment}`;
    increment += 1;
  }

  return candidate;
}

async function listTakenProjectIdentifiers(): Promise<{
  takenIds: Set<string>;
  takenPrefixes: Set<string>;
}> {
  const rows = await db
    .select({
      key: projects.key,
      namespace: projects.namespace,
    })
    .from(projects);

  return {
    takenIds: new Set(rows.map((row) => row.key)),
    takenPrefixes: new Set(rows.map((row) => row.namespace).filter((value): value is string => Boolean(value))),
  };
}

async function assertProjectIdentifierAvailability(input: {
  projectId: string;
  key: string;
  namespace: string | null;
}): Promise<void> {
  const rows = await db
    .select({
      id: projects.id,
      key: projects.key,
      namespace: projects.namespace,
    })
    .from(projects)
    .where(
      and(
        ne(projects.id, input.projectId),
        input.namespace
          ? or(eq(projects.key, input.key), eq(projects.namespace, input.namespace))
          : eq(projects.key, input.key)
      )
    );

  if (rows.some((row) => row.key === input.key)) {
    throw new ValidationError(`Project key "${input.key}" is already in use.`);
  }

  if (input.namespace && rows.some((row) => row.namespace === input.namespace)) {
    throw new ValidationError(`Project prefix "${input.namespace}" is already in use.`);
  }
}

function parseGeneratedIdentifierJson(raw: string): { modId?: string; modPrefix?: string } | null {
  const cleaned = stripMarkdownCodeFences(raw);
  try {
    const parsed = JSON.parse(cleaned) as { modId?: unknown; modPrefix?: unknown };
    return {
      modId: typeof parsed.modId === 'string' ? parsed.modId : undefined,
      modPrefix: typeof parsed.modPrefix === 'string' ? parsed.modPrefix : undefined,
    };
  } catch {
    return null;
  }
}

export async function ensureProjectById(projectId: string): Promise<{
  id: string;
  key: string;
  name: string;
  kind: ProjectKind;
}> {
  try {
    const [project] = await db
      .select({
        id: projects.id,
        key: projects.key,
        name: projects.name,
        kind: projects.kind,
      })
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1);

    if (!project) {
      throw new NotFoundError('Project', projectId);
    }

    return project;
  } catch (error) {
    if (error instanceof NotFoundError) throw error;
    throw new DatabaseError(`Failed to resolve project '${projectId}'`, error);
  }
}

export async function ensureDefaultProject(): Promise<{
  id: string;
  key: string;
  name: string;
  kind: ProjectKind;
}> {
  try {
    return await db.transaction(async (tx) => {
      await tx
        .insert(projects)
        .values({
          key: DEFAULT_PROJECT_KEY,
          name: DEFAULT_PROJECT_NAME,
          kind: 'vanilla',
          description: 'Auto-created default workspace for Sims 4 base game strings.',
          sourceLocale: 'en',
          targetLocale: 'vi',
        })
        .onConflictDoNothing({
          target: [projects.key],
        });

      const [project] = await tx
        .select({
          id: projects.id,
          key: projects.key,
          name: projects.name,
          kind: projects.kind,
        })
        .from(projects)
        .where(eq(projects.key, DEFAULT_PROJECT_KEY))
        .limit(1);

      if (!project) {
        throw new DatabaseError(
          `Failed to auto-create default project (${DEFAULT_PROJECT_KEY})`
        );
      }

      return project;
    });
  } catch (error) {
    if (error instanceof DatabaseError) throw error;
    throw new DatabaseError('Failed to ensure default project', error);
  }
}

function getVanillaWorkspaceFileSlug(packTag: string): string {
  if (packTag === DEFAULT_PACK_TAG) {
    return DEFAULT_FILE_SLUG;
  }

  return packTag.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

function getVanillaWorkspaceFileTitle(packTag: string): string {
  if (packTag === DEFAULT_PACK_TAG) {
    return DEFAULT_FILE_TITLE;
  }

  const displayName = getPackDisplayName(packTag) || packTag;
  const [, ...rest] = displayName.split(' - ');
  return rest.length > 0 ? rest.join(' - ') : displayName;
}

async function findDefaultWorkspaceAssignment(
  executor: Pick<typeof db, 'select'>
): Promise<DefaultWorkspaceAssignment | undefined> {
  const [assignment] = await executor
    .select({
      workspaceKind: projects.kind,
      projectId: projects.id,
      projectKey: projects.key,
      projectName: projects.name,
      fileId: projectFiles.id,
      fileSlug: projectFiles.slug,
      fileTitle: projectFiles.title,
      sourceScopeKind: projectFiles.sourceScopeKind,
      sourceScopeKey: projectFiles.sourceScopeKey,
      sourceLabel: projectFiles.title,
    })
    .from(projects)
    .innerJoin(projectFiles, eq(projectFiles.projectId, projects.id))
    .where(
      and(
        eq(projects.key, DEFAULT_PROJECT_KEY),
        eq(projectFiles.slug, DEFAULT_FILE_SLUG)
      )
    )
    .limit(1);
  return assignment;
}

/** For reads: skips the scan for new packs and the inserts of `ensureDefaultWorkspaceAssignment` once the workspace exists. */
export async function getDefaultWorkspaceAssignment(): Promise<DefaultWorkspaceAssignment> {
  try {
    return (await findDefaultWorkspaceAssignment(db)) ?? (await ensureDefaultWorkspaceAssignment());
  } catch (error) {
    if (error instanceof DatabaseError) throw error;
    throw new DatabaseError('Failed to load default workspace assignment', error);
  }
}

/** Creates the default project and one file per English source pack; every import of source rows must call it. */
export async function ensureDefaultWorkspaceAssignment(): Promise<DefaultWorkspaceAssignment> {
  try {
    return await db.transaction(async (tx) => {
      const existingAssignment = await findDefaultWorkspaceAssignment(tx);

      await tx
        .insert(projects)
        .values({
          key: DEFAULT_PROJECT_KEY,
          name: DEFAULT_PROJECT_NAME,
          kind: 'vanilla',
          description: 'Auto-created default workspace for Sims 4 base game strings.',
          sourceLocale: 'en',
          targetLocale: 'vi',
        })
        .onConflictDoNothing({
          target: [projects.key],
        });

      const [project] = await tx
        .select({
          id: projects.id,
        })
        .from(projects)
        .where(eq(projects.key, DEFAULT_PROJECT_KEY))
        .limit(1);

      if (!project) {
        throw new DatabaseError(
          `Failed to auto-create default project (${DEFAULT_PROJECT_KEY})`
        );
      }

      const englishQueryValues = getLocaleQueryValues(DEFAULT_LOCALE_NAME);
      const packRows = await tx
        .select({ pack: lot51StringSources.pack })
        .from(lot51StringSources)
        .where(inArray(lot51StringSources.lang, englishQueryValues))
        .groupBy(lot51StringSources.pack)
        .orderBy(asc(lot51StringSources.pack));

      const packTags = [
        ...new Set(
          [DEFAULT_PACK_TAG, ...packRows.map((row) => normalizePackTag(row.pack)).filter(Boolean)] as string[]
        ),
      ];

      if (packTags.length > 0) {
        await tx
          .insert(projectFiles)
          .values(
            packTags.map((packTag) => ({
              projectId: project.id,
              slug: getVanillaWorkspaceFileSlug(packTag),
              title: getVanillaWorkspaceFileTitle(packTag),
              sourceFormat: 'stbl' as const,
              sourceScopeKind: 'pack' as const,
              sourceScopeKey: packTag,
            }))
          )
          .onConflictDoNothing({
            target: [projectFiles.projectId, projectFiles.sourceScopeKind, projectFiles.sourceScopeKey],
          });
      }

      const [assignment] = await tx
        .select({
          workspaceKind: projects.kind,
          projectId: projects.id,
          projectKey: projects.key,
          projectName: projects.name,
          fileId: projectFiles.id,
          fileSlug: projectFiles.slug,
          fileTitle: projectFiles.title,
          sourceScopeKind: projectFiles.sourceScopeKind,
          sourceScopeKey: projectFiles.sourceScopeKey,
          sourceLabel: projectFiles.title,
        })
        .from(projects)
        .innerJoin(projectFiles, eq(projectFiles.projectId, projects.id))
        .where(
          and(
            eq(projects.key, DEFAULT_PROJECT_KEY),
            eq(projectFiles.sourceScopeKind, 'pack'),
            eq(projectFiles.sourceScopeKey, DEFAULT_PACK_TAG)
          )
        )
        .limit(1);

      if (!assignment) {
        throw new DatabaseError(
          `Failed to auto-create default workspace assignment (${DEFAULT_PROJECT_KEY}/${DEFAULT_FILE_SLUG})`
        );
      }

      return existingAssignment ?? assignment;
    });
  } catch (error) {
    if (error instanceof DatabaseError) throw error;
    throw new DatabaseError('Failed to ensure default workspace assignment', error);
  }
}

export async function listProjects(options?: {
  kind?: ProjectKind;
  includeArchived?: boolean;
}): Promise<ProjectListItem[]> {
  try {
    const whereClauses = [];
    if (options?.kind) {
      whereClauses.push(eq(projects.kind, options.kind));
    }
    if (!options?.includeArchived) {
      whereClauses.push(eq(projects.isArchived, false));
    }

    return await db
      .select({
        id: projects.id,
        key: projects.key,
        name: projects.name,
        kind: projects.kind,
        namespace: projects.namespace,
        author: projects.author,
        upstreamUrl: projects.upstreamUrl,
        description: projects.description,
        sourceLocale: projects.sourceLocale,
        targetLocale: projects.targetLocale,
        isArchived: projects.isArchived,
      })
      .from(projects)
      .where(whereClauses.length > 0 ? and(...whereClauses) : undefined)
      .orderBy(
        sql`case when ${projects.kind} = 'vanilla' then 0 else 1 end`,
        asc(projects.name)
      );
  } catch (error) {
    throw new DatabaseError('Failed to list projects', error);
  }
}

export async function listProjectFiles(projectId?: string): Promise<ProjectFileListItem[]> {
  try {
    return await db
      .select({
        id: projectFiles.id,
        projectId: projectFiles.projectId,
        slug: projectFiles.slug,
        title: projectFiles.title,
        sourceFormat: projectFiles.sourceFormat,
        sourceScopeKind: projectFiles.sourceScopeKind,
        sourceScopeKey: projectFiles.sourceScopeKey,
        checksum: projectFiles.checksum,
        importedAt: projectFiles.importedAt,
      })
      .from(projectFiles)
      .where(projectId ? eq(projectFiles.projectId, projectId) : undefined)
      .orderBy(asc(projectFiles.title));
  } catch (error) {
    throw new DatabaseError('Failed to list project files', error);
  }
}

export async function createProject(input: {
  key: string;
  name: string;
  kind: ProjectKind;
  namespace?: string | null;
  author?: string | null;
  upstreamUrl?: string | null;
  description?: string | null;
  sourceLocale?: string;
  targetLocale?: string;
}): Promise<ProjectListItem> {
  const key = sanitizeProjectKey(input.key);
  const name = input.name.trim();
  if (!name) {
    throw new ValidationError('Project name cannot be empty.');
  }

  try {
    const [created] = await db
      .insert(projects)
      .values({
        key,
        name,
        kind: input.kind,
        namespace: input.namespace?.trim() || null,
        author: input.author?.trim() || null,
        upstreamUrl: input.upstreamUrl?.trim() || null,
        description: input.description?.trim() || null,
        sourceLocale: input.sourceLocale?.trim() || 'en',
        targetLocale: input.targetLocale?.trim() || 'vi',
      })
      .returning({
        id: projects.id,
        key: projects.key,
        name: projects.name,
        kind: projects.kind,
        namespace: projects.namespace,
        author: projects.author,
        upstreamUrl: projects.upstreamUrl,
        description: projects.description,
        sourceLocale: projects.sourceLocale,
        targetLocale: projects.targetLocale,
        isArchived: projects.isArchived,
      });

    return created;
  } catch (error) {
    if (error instanceof ValidationError) throw error;
    throw new DatabaseError(`Failed to create project '${key}'`, error);
  }
}

export async function updateProject(
  projectId: string,
  input: UpdateProjectInput
): Promise<ProjectListItem> {
  const existing = await ensureProjectById(projectId);
  if (existing.kind !== 'mod') {
    throw new ValidationError('Only mod projects can be edited.');
  }

  const name = input.name.trim();
  const key = sanitizeProjectKey(input.key);
  const namespace = input.namespace?.trim() ? sanitizeNamespace(input.namespace) : null;
  const author = input.author?.trim() || null;

  if (!name) {
    throw new ValidationError('Project name cannot be empty.');
  }

  await assertProjectIdentifierAvailability({
    projectId,
    key,
    namespace,
  });

  try {
    const [updated] = await db
      .update(projects)
      .set({
        name,
        key,
        namespace,
        author,
        updatedAt: new Date(),
      })
      .where(eq(projects.id, projectId))
      .returning({
        id: projects.id,
        key: projects.key,
        name: projects.name,
        kind: projects.kind,
        namespace: projects.namespace,
        author: projects.author,
        upstreamUrl: projects.upstreamUrl,
        description: projects.description,
        sourceLocale: projects.sourceLocale,
        targetLocale: projects.targetLocale,
        isArchived: projects.isArchived,
      });

    await db.insert(auditLog).values({
      action: 'project.updated',
      entityType: 'projects',
      entityId: null,
        details: {
          projectId,
          key,
          namespace,
        },
        performedBy: input.updatedBy,
    });

    return updated;
  } catch (error) {
    if (error instanceof ValidationError || error instanceof NotFoundError) throw error;
    throw new DatabaseError(`Failed to update project '${projectId}'`, error);
  }
}

export async function createProjectFile(input: {
  projectId: string;
  slug: string;
  title: string;
  sourceFormat: ProjectSourceFormat;
  sourceScopeKind: SourceScopeKind;
  sourceScopeKey: string;
  checksum?: string | null;
  importedAt?: Date | null;
}): Promise<ProjectFileListItem> {
  const slug = sanitizeSlug(input.slug);
  const title = input.title.trim();
  const sourceScopeKey = input.sourceScopeKey.trim();

  if (!title) {
    throw new ValidationError('Project file title cannot be empty.');
  }

  if (!sourceScopeKey) {
    throw new ValidationError('sourceScopeKey cannot be empty.');
  }

  await ensureProjectById(input.projectId);

  try {
    const [created] = await db
      .insert(projectFiles)
      .values({
        projectId: input.projectId,
        slug,
        title,
        sourceFormat: input.sourceFormat,
        sourceScopeKind: input.sourceScopeKind,
        sourceScopeKey,
        checksum: input.checksum?.trim() || null,
        importedAt: input.importedAt ?? null,
      })
      .returning({
        id: projectFiles.id,
        projectId: projectFiles.projectId,
        slug: projectFiles.slug,
        title: projectFiles.title,
        sourceFormat: projectFiles.sourceFormat,
        sourceScopeKind: projectFiles.sourceScopeKind,
        sourceScopeKey: projectFiles.sourceScopeKey,
        checksum: projectFiles.checksum,
        importedAt: projectFiles.importedAt,
      });

    return created;
  } catch (error) {
    if (error instanceof ValidationError || error instanceof NotFoundError) throw error;
    throw new DatabaseError(`Failed to create project file '${slug}'`, error);
  }
}

export async function createProjectFileFromUpload(input: {
  projectId: string;
  originalFilename: string;
  checksum?: string | null;
  importedAt?: Date | null;
}): Promise<ProjectFileListItem> {
  const filenameBase = stripExtension(input.originalFilename);
  const baseSlug = sanitizeSlug(filenameBase);
  const baseTitle = humanizeFilenameBase(filenameBase) || filenameBase;

  await ensureProjectById(input.projectId);

  try {
    const existingFiles = await listProjectFiles(input.projectId);
    const slugSet = new Set(existingFiles.map((file) => file.slug));
    const scopeKeySet = new Set(existingFiles.map((file) => file.sourceScopeKey));

    let slug = baseSlug;
    let sourceScopeKey = baseSlug;
    let suffix = 2;

    while (slugSet.has(slug) || scopeKeySet.has(sourceScopeKey)) {
      slug = `${baseSlug}-${suffix}`;
      sourceScopeKey = `${baseSlug}-${suffix}`;
      suffix += 1;
    }

    return await createProjectFile({
      projectId: input.projectId,
      slug,
      title: baseTitle,
      sourceFormat: inferProjectSourceFormatFromFilename(input.originalFilename),
      sourceScopeKind: 'mod_file',
      sourceScopeKey,
      checksum: input.checksum ?? null,
      importedAt: input.importedAt ?? new Date(),
    });
  } catch (error) {
    if (error instanceof ValidationError || error instanceof NotFoundError) throw error;
    throw new DatabaseError(`Failed to create upload-backed project file for '${input.originalFilename}'`, error);
  }
}

function inferProjectSourceFormatFromFilename(filename: string): ProjectSourceFormat {
  const lowered = filename.trim().toLowerCase();
  if (lowered.endsWith('.csv')) return 'csv';
  if (lowered.endsWith('.xlsx') || lowered.endsWith('.xls')) return 'xlsx';
  if (lowered.endsWith('.json')) return 'json';
  if (lowered.endsWith('.stbl')) return 'stbl';
  return 'package_export';
}

export async function generateUniqueProjectIdentifiers(input: {
  modName: string;
  author?: string | null;
}): Promise<ProjectIdentifierPair> {
  const modName = input.modName.trim();
  const author = input.author?.trim() || null;

  if (!modName) {
    throw new ValidationError('modName is required.');
  }

  const { takenIds, takenPrefixes } = await listTakenProjectIdentifiers();

  const prompt = `You are a specialized naming assistant for The Sims 4 Mod projects. Based on the Mod Name and Author, generate a unique "modId" and a "modPrefix".
RULES:
1. "modId": lowercase snake_case (e.g., "wicked_whims_extended").
2. "modPrefix": Uppercase alphanumeric. Do NOT limit to 3-5 chars; it can be longer to ensure uniqueness.
3. ABSOLUTE FORBIDDEN LIST: Do NOT use any IDs from: [${[...takenIds].join(', ')}] or any Prefixes from: [${[...takenPrefixes].join(', ')}].
4. Output ONLY a raw JSON object: { "modId": "...", "modPrefix": "..." }.

Mod Name: ${modName}
Author: ${author ?? 'Unknown'}`;

  let aiResult: { modId?: string; modPrefix?: string } | null = null;
  let usedFallback = false;

  try {
    const responseText = await invokeConfiguredChatTextWithSlot(
      { prompt, format: 'json' },
      { label: 'Project identifier generation' }
    );
    aiResult = parseGeneratedIdentifierJson(responseText);
  } catch {
    usedFallback = true;
  }

  if (!aiResult?.modId || !aiResult?.modPrefix) {
    usedFallback = true;
  }

  const modIdCandidate = aiResult?.modId ? slugifyModName(aiResult.modId) : buildFallbackModId(modName);
  const modPrefixCandidate = aiResult?.modPrefix
    ? sanitizeNamespace(aiResult.modPrefix)
    : buildFallbackModPrefix(modName, author);

  const modId = ensureUniqueModId(modIdCandidate, author, takenIds);
  takenIds.add(modId);
  const modPrefix = ensureUniqueModPrefix(modPrefixCandidate, author, takenPrefixes);
  takenPrefixes.add(modPrefix);

  return {
    modId,
    modPrefix,
    usedFallback,
  };
}

/** What a project delete would remove now, with the token that lets exactly this delete run. Deletes nothing. */
export async function confirmProjectDelete(input: {
  projectId: string;
  deletedBy: string;
}): Promise<{ confirmationToken: string; translationCount: number }> {
  try {
    const project = await ensureProjectById(input.projectId);
    if (project.kind !== 'mod') {
      throw new ValidationError('Only mod projects can be deleted.');
    }

    // Same order as lockTranslationsForDelete, so the same rows give the same row set.
    const rows = await db
      .select({ id: translations.id })
      .from(translations)
      .where(eq(translations.projectId, input.projectId))
      .orderBy(asc(translations.id));
    const ids = rows.map((row) => row.id);
    return {
      translationCount: ids.length,
      confirmationToken: createBulkDeleteConfirmationToken({ actor: input.deletedBy, projectId: input.projectId }, ids),
    };
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ValidationError) throw error;
    throw new DatabaseError(`Failed to count the translations of project '${input.projectId}'`, error);
  }
}

export async function deleteProjectCascade(input: {
  projectId: string;
  deletedBy: string;
  confirmationToken?: string;
}): Promise<ProjectDeletionSummary> {
  try {
    const summary = await db.transaction(async (tx) => {
      const [project] = await tx
        .select({
          id: projects.id,
          name: projects.name,
          kind: projects.kind,
        })
        .from(projects)
        .where(eq(projects.id, input.projectId))
        .limit(1);

      if (!project) {
        throw new NotFoundError('Project', input.projectId);
      }

      if (project.kind !== 'mod') {
        throw new ValidationError('Only mod projects can be deleted.');
      }

      const confirmationScope = { actor: input.deletedBy, projectId: input.projectId };
      const confirmedRowSet = readBulkDeleteConfirmationToken(confirmationScope, input.confirmationToken);

      const fileRows = await tx
        .select({
          id: projectFiles.id,
        })
        .from(projectFiles)
        .where(eq(projectFiles.projectId, input.projectId));

      const fileIds = fileRows.map((row) => row.id);

      const translationIds = await lockTranslationsForDelete(tx, eq(translations.projectId, input.projectId));
      if (bulkDeleteRowSet(translationIds) !== confirmedRowSet) {
        throw new ConfirmationRequiredError('The translations of this project changed after the confirmation.', confirmationScope);
      }
      const [{ archivedVersions }] = await tx
        .select({ archivedVersions: count() })
        .from(translationVersions)
        .innerJoin(translations, eq(translations.id, translationVersions.translationId))
        .where(eq(translations.projectId, input.projectId));

      const sourceRows = await tx
        .select({
          id: projectSourceStrings.id,
        })
        .from(projectSourceStrings)
        .where(eq(projectSourceStrings.projectId, input.projectId));

      if (translationIds.length > 0) {
        await archiveLockedTranslations(tx, translationIds, input.deletedBy);
        await tx.delete(translations).where(translationIdIn(translationIds));
      }

      if (sourceRows.length > 0) {
        await tx.delete(projectSourceStrings).where(eq(projectSourceStrings.projectId, input.projectId));
      }

      if (fileIds.length > 0) {
        await tx.delete(projectFiles).where(inArray(projectFiles.id, fileIds));
      }

      await tx.delete(projects).where(eq(projects.id, input.projectId));

      await tx.insert(auditLog).values({
        action: 'project.deleted',
        entityType: 'projects',
        entityId: null,
        details: {
          projectId: project.id,
          projectName: project.name,
          deletedFiles: fileIds.length,
          deletedSourceStrings: sourceRows.length,
          deletedTranslations: translationIds.length,
          archivedTranslations: translationIds.length,
          archivedVersions,
        },
        performedBy: input.deletedBy,
      });

      return {
        projectId: project.id,
        projectName: project.name,
        deletedFiles: fileIds.length,
        deletedSourceStrings: sourceRows.length,
        deletedTranslations: translationIds.length,
      };
    });

    console.log('[ProjectDelete]', summary);
    return summary;
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ValidationError || error instanceof ConfirmationRequiredError) throw error;
    throw new DatabaseError(`Failed to delete project '${input.projectId}'`, error);
  }
}

export async function getApprovedCountsByFile(): Promise<Record<string, number>> {
  try {
    const rows = await db
      .select({ fileId: translations.fileId, total: count() })
      .from(translations)
      .where(and(eq(translations.status, 'approved'), eq(translations.targetLocale, WORKSPACE_TARGET_LOCALE)))
      .groupBy(translations.fileId);
    return Object.fromEntries(rows.map((row) => [row.fileId, Number(row.total)]));
  } catch (error) {
    throw new DatabaseError('Failed to load approved counts', error);
  }
}

export async function getWorkspaceOptions(): Promise<{
  defaults: {
    resolvedScope: ResolvedWorkspaceScope;
  };
  projects: ProjectListItem[];
  filesByProject: Record<string, Array<ProjectFileListItem & { approvedCount: number }>>;
}> {
  try {
    const [assignment, allProjects, allFiles, approvedByFile] = await Promise.all([
      getDefaultWorkspaceAssignment(),
      listProjects({ includeArchived: false }),
      listProjectFiles(),
      getApprovedCountsByFile(),
    ]);

    return {
      defaults: {
        resolvedScope: assignment,
      },
      projects: allProjects,
      filesByProject: allFiles.reduce<Record<string, Array<ProjectFileListItem & { approvedCount: number }>>>(
        (acc, file) => {
          acc[file.projectId] ??= [];
          acc[file.projectId].push({ ...file, approvedCount: approvedByFile[file.id] ?? 0 });
          return acc;
        },
        {}
      ),
    };
  } catch (error) {
    throw new DatabaseError('Failed to load workspace options', error);
  }
}
