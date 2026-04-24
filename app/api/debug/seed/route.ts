import { NextResponse } from 'next/server';
import { asc, eq, isNull, or } from 'drizzle-orm';
import { db } from '@/db';
import { projectFiles, projects, translations } from '@/db/schema';
import { formatErrorResponse } from '@/lib/errors';

export const dynamic = 'force-dynamic';

const DEFAULT_PROJECT_KEY = 'sims4-localization';
const DEFAULT_PROJECT_NAME = 'Sims 4 Localization';
const DEFAULT_FILE_SLUG = 'main-strings';
const DEFAULT_FILE_TITLE = 'Main Strings';

async function seedWorkspace() {
  return db.transaction(async (tx) => {
    let createdProject = false;
    let createdProjectFile = false;

    let [project] = await tx
      .select()
      .from(projects)
      .orderBy(asc(projects.createdAt))
      .limit(1);

    if (!project) {
      [project] = await tx
        .insert(projects)
        .values({
          key: DEFAULT_PROJECT_KEY,
          name: DEFAULT_PROJECT_NAME,
          description: 'One-time seeded default workspace project for the Sims 4 UI.',
          sourceLocale: 'en',
          targetLocale: 'vi',
        })
        .returning();
      createdProject = true;
    }

    let [file] = await tx
      .select()
      .from(projectFiles)
      .where(eq(projectFiles.projectId, project.id))
      .orderBy(asc(projectFiles.createdAt))
      .limit(1);

    if (!file) {
      [file] = await tx
        .insert(projectFiles)
        .values({
          projectId: project.id,
          slug: DEFAULT_FILE_SLUG,
          title: DEFAULT_FILE_TITLE,
          sourceFormat: 'stbl',
          sourceScopeKind: 'pack',
          sourceScopeKey: 'BASE_GAME',
        })
        .returning();
      createdProjectFile = true;
    }

    const orphanedBefore = await tx
      .select({ id: translations.id })
      .from(translations)
      .where(or(isNull(translations.projectId), isNull(translations.fileId)));

    const updatedRows = orphanedBefore.length
      ? await tx
          .update(translations)
          .set({
            projectId: project.id,
            fileId: file.id,
            updatedAt: new Date(),
          })
          .where(or(isNull(translations.projectId), isNull(translations.fileId)))
          .returning({ id: translations.id })
      : [];

    return {
      project: {
        id: project.id,
        key: project.key,
        name: project.name,
        created: createdProject,
      },
      file: {
        id: file.id,
        slug: file.slug,
        title: file.title,
        created: createdProjectFile,
      },
      orphanedTranslationsFound: orphanedBefore.length,
      orphanedTranslationsUpdated: updatedRows.length,
    };
  });
}

async function handleSeedRequest() {
  try {
    const result = await seedWorkspace();

    return NextResponse.json({
      success: true,
      message: 'Workspace seed completed.',
      data: result,
    });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json(
      {
        success: false,
        error: formatted.error,
      },
      { status: formatted.status }
    );
  }
}

export async function GET() {
  return handleSeedRequest();
}

export async function POST() {
  return handleSeedRequest();
}
