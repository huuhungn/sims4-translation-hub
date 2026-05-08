import { NextResponse } from 'next/server';
import sharp from 'sharp';

export const dynamic = 'force-dynamic';

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB (before compression)
const HEADER_MAX_WIDTH = 460; // Steam header standard width
const HEADER_MAX_HEIGHT = 215;
const WEBP_QUALITY = 80;
const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
]);

function fail(message: string, status = 400) {
  return NextResponse.json(
    { success: false, error: { message } },
    { status }
  );
}

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const file = formData.get('file');

    if (!file || !(file instanceof File)) {
      return fail('No image file provided.');
    }

    if (!ALLOWED_MIME_TYPES.has(file.type)) {
      return fail(`Unsupported file type: ${file.type}. Allowed: JPEG, PNG, WebP, GIF, AVIF.`);
    }

    if (file.size > MAX_FILE_SIZE) {
      return fail(`File is too large (${(file.size / 1024 / 1024).toFixed(1)} MB). Maximum is 10 MB.`);
    }

    const rawBuffer = Buffer.from(await file.arrayBuffer());

    // Auto-compress: resize to header dimensions and convert to WebP
    const compressed = await sharp(rawBuffer)
      .resize(HEADER_MAX_WIDTH, HEADER_MAX_HEIGHT, {
        fit: 'cover',
        position: 'center',
      })
      .webp({ quality: WEBP_QUALITY })
      .toBuffer();

    const dataUri = `data:image/webp;base64,${compressed.toString('base64')}`;

    const originalKB = (file.size / 1024).toFixed(0);
    const compressedKB = (compressed.length / 1024).toFixed(0);

    return NextResponse.json({
      success: true,
      data: {
        url: dataUri,
        originalSize: file.size,
        compressedSize: compressed.length,
        message: `Compressed: ${originalKB} KB → ${compressedKB} KB (${HEADER_MAX_WIDTH}×${HEADER_MAX_HEIGHT} WebP)`,
      },
    });
  } catch (error) {
    console.error('[upload-image] Upload failed:', error);
    return fail('Internal server error during image upload.', 500);
  }
}
