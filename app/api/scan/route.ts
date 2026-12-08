import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AiProviderError, extractBdDocumentWithAi } from '@/lib/ai-provider';
import { isRequestAuthorized } from '@/lib/pin-auth';

// Closest Vercel edge/serverless region to Bangladesh
export const preferredRegion = 'sin1';
export const maxDuration = 25;

const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
type AllowedMimeType = (typeof ALLOWED_MIME_TYPES)[number];

const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4MB

const JsonScanSchema = z.object({
  imageBase64: z.string().min(10, 'ছবির ডেটা খালি।'),
  mimeType: z.enum(ALLOWED_MIME_TYPES),
  padZero: z.boolean().optional().default(true),
});

function isAllowedMime(mime: string): mime is AllowedMimeType {
  return (ALLOWED_MIME_TYPES as readonly string[]).includes(mime);
}

export async function POST(req: NextRequest) {
  if (!isRequestAuthorized(req)) {
    return NextResponse.json(
      { error: 'অনুমতি নেই। অনুগ্রহ করে আগে পিন দিয়ে আনলক করুন।' },
      { status: 401 }
    );
  }

  try {
    const contentType = req.headers.get('content-type') || '';
    let base64 = '';
    let mimeType: AllowedMimeType = 'image/webp';
    let padZero = true;

    if (contentType.includes('multipart/form-data')) {
      const form = await req.formData();
      const uploaded = form.get('image') ?? form.get('file');
      const padRaw = form.get('padZero');
      if (typeof padRaw === 'string') {
        padZero = padRaw !== 'false';
      }

      if (!(uploaded instanceof File)) {
        return NextResponse.json(
          { error: 'কোনো ছবি পাওয়া যায়নি। অনুগ্রহ করে আবার ছবি দিন।' },
          { status: 400 }
        );
      }

      const detectedMime = uploaded.type || 'image/jpeg';
      if (!isAllowedMime(detectedMime)) {
        return NextResponse.json(
          { error: 'শুধুমাত্র WebP, JPEG বা PNG ছবি সাপোর্টেড।' },
          { status: 400 }
        );
      }

      if (uploaded.size > MAX_IMAGE_BYTES) {
        return NextResponse.json(
          { error: 'ছবির আকার ৪ মেগাবাইটের বেশি হতে পারবে না।' },
          { status: 413 }
        );
      }

      const buffer = Buffer.from(await uploaded.arrayBuffer());
      base64 = buffer.toString('base64');
      mimeType = detectedMime;
    } else {
      const rawBody = await req.json();
      const parsed = JsonScanSchema.safeParse(rawBody);
      if (!parsed.success) {
        return NextResponse.json(
          { error: 'ছবির ফরম্যাট সঠিক নয়। WebP, JPEG বা PNG ছবি দিন।' },
          { status: 400 }
        );
      }

      base64 = parsed.data.imageBase64.replace(/^data:image\/\w+;base64,/, '');
      mimeType = parsed.data.mimeType;
      padZero = parsed.data.padZero;

      const approxBytes = Math.ceil((base64.length * 3) / 4);
      if (approxBytes > MAX_IMAGE_BYTES) {
        return NextResponse.json(
          { error: 'ছবির আকার ৪ মেগাবাইটের বেশি হতে পারবে না।' },
          { status: 413 }
        );
      }
    }

    const result = await extractBdDocumentWithAi(base64, mimeType, padZero);

    return NextResponse.json({
      data: result.data,
      meta: result.meta,
      modelUsed: result.meta.modelUsed,
    });
  } catch (err) {
    if (err instanceof AiProviderError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json(
      { error: 'স্ক্যান করার সময় একটি ত্রুটি হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।' },
      { status: 500 }
    );
  }
}
