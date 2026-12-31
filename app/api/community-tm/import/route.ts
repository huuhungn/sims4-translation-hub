import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, ok } from '@/app/api/_lib/api-response';
import { ValidationError } from '@/lib/errors';
import { CommunityTmParseError, parseCommunityTmFile } from '@/lib/community-tm-import';
import { importCommunityTmEntries } from '@/services/community-tm.service';

export const dynamic = 'force-dynamic';

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

const uploadSchema = z.object({
  file: z
    .instanceof(File, { message: 'A file is required in "file".' })
    .refine((file) => /\.(dct|xml|json)$/i.test(file.name), 'Unsupported file type. Use .dct, .xml or .json.')
    .refine((file) => file.size > 0, 'The file is empty.')
    .refine((file) => file.size <= MAX_UPLOAD_BYTES, `File is too large. Maximum is ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`),
});

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const parsedUpload = uploadSchema.safeParse({ file: formData.get('file') });
    if (!parsedUpload.success) {
      throw new ValidationError(parsedUpload.error.issues[0]?.message ?? 'Invalid upload.');
    }
    const { file } = parsedUpload.data;

    let result;
    try {
      result = parseCommunityTmFile(new Uint8Array(await file.arrayBuffer()));
    } catch (error) {
      if (error instanceof CommunityTmParseError) throw new ValidationError(error.message);
      throw error;
    }

    const imported = await importCommunityTmEntries(result.entries, file.name);
    return ok({
      parsed: result.entries.length + result.skipped,
      inserted: imported.inserted,
      skipped: result.skipped + imported.skipped,
    });
  } catch (error) {
    return fail(error);
  }
}
