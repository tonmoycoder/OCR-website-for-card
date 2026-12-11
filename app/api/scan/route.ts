import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AiProviderError, extractBdDocumentWithAi } from '@/lib/vision-engine';
import { isRequestAuthorized } from '@/lib/pin-auth';

// Closest Vercel region to Bangladesh
export const preferredRegion = 'sin1';
export const maxDuration = 25;

const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
type AllowedMimeType = (typeof ALLOWED_MIME_TYPES)[number];

const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4MB

const JsonScanSchema = z.object({
  imageBase64: z.string().min(10, 'ছবির ডেটা খালি।'),
  mimeType: z.enum(ALLOWED_MIME_TYPES),
  padZero: z.boolean().optional().default(true),
  deepScan: z.boolean().optional().default(false),
  deepMode: z.boolean().optional().default(false),
  includeParentEnglish: z.boolean().optional().default(false),
});

function isAllowedMime(mime: string): mime is AllowedMimeType {
  return (ALLOWED_MIME_TYPES as readonly string[]).includes(mime);
}

export async function POST(req: NextRequest) {
  if (!isRequestAuthorized(req)) {
    return NextResponse.json(
      {
        ok: false,
        code: 'UNAUTHORIZED',
        error: 'অনুমতি নেই। অনুগ্রহ করে আগে পিন দিয়ে আনলক করুন।',
        debug: 'Missing or invalid PIN session cookie',
      },
      { status: 401 }
    );
  }

  try {
    const contentType = req.headers.get('content-type') || '';
    let base64 = '';
    let mimeType: AllowedMimeType = 'image/jpeg';
    let padZero = true;
    let deepScan = false;
    let includeParentEnglish = false;

    if (contentType.includes('multipart/form-data')) {
      const form = await req.formData();
      const uploaded = form.get('image') ?? form.get('file');
      const padRaw = form.get('padZero');
      const deepRaw = form.get('deepMode') ?? form.get('deepScan');
      const parentEnRaw = form.get('includeParentEnglish');
      if (typeof padRaw === 'string') {
        padZero = padRaw !== 'false';
      }
      if (typeof deepRaw === 'string') {
        deepScan = deepRaw === 'true';
      }
      if (typeof parentEnRaw === 'string') {
        includeParentEnglish = parentEnRaw === 'true';
      }

      if (!(uploaded instanceof File)) {
        return NextResponse.json(
          {
            ok: false,
            code: 'BAD_REQUEST',
            error: 'কোনো ছবি পাওয়া যায়নি। অনুগ্রহ করে আবার ছবি দিন।',
            debug: 'FormData missing image file',
          },
          { status: 400 }
        );
      }

      const detectedMime = uploaded.type || 'image/jpeg';
      if (!isAllowedMime(detectedMime)) {
        return NextResponse.json(
          {
            ok: false,
            code: 'BAD_REQUEST',
            error: 'শুধুমাত্র JPEG, PNG বা WebP ছবি সাপোর্টেড।',
            debug: `Unsupported MIME: ${detectedMime}`,
          },
          { status: 400 }
        );
      }

      if (uploaded.size > MAX_IMAGE_BYTES) {
        return NextResponse.json(
          {
            ok: false,
            code: 'BAD_REQUEST',
            error: 'ছবির আকার ৪ মেগাবাইটের বেশি হতে পারবে না।',
            debug: `Size ${uploaded.size} > ${MAX_IMAGE_BYTES}`,
          },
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
          {
            ok: false,
            code: 'BAD_REQUEST',
            error: 'ছবির ফরম্যাট সঠিক নয়। JPEG, PNG বা WebP ছবি দিন।',
            debug: parsed.error.issues.map((i) => i.message).join('; '),
          },
          { status: 400 }
        );
      }

      base64 = parsed.data.imageBase64.replace(/^data:image\/\w+;base64,/, '');
      mimeType = parsed.data.mimeType;
      padZero = parsed.data.padZero;
      deepScan = parsed.data.deepMode || parsed.data.deepScan;
      includeParentEnglish = parsed.data.includeParentEnglish;

      const approxBytes = Math.ceil((base64.length * 3) / 4);
      if (approxBytes > MAX_IMAGE_BYTES) {
        return NextResponse.json(
          {
            ok: false,
            code: 'BAD_REQUEST',
            error: 'ছবির আকার ৪ মেগাবাইটের বেশি হতে পারবে না।',
            debug: `Approx size ${approxBytes} > ${MAX_IMAGE_BYTES}`,
          },
          { status: 413 }
        );
      }
    }

    const result = await extractBdDocumentWithAi(base64, mimeType, {
      padZero,
      deepScan,
      includeParentEnglish,
    });

    return NextResponse.json({
      ok: true,
      data: result.data,
      meta: result.meta,
      modelUsed: result.meta.modelUsed,
    });
  } catch (err) {
    if (err instanceof AiProviderError) {
      return NextResponse.json(
        {
          ok: false,
          code: err.code,
          error: err.message,
          debug: err.debug,
        },
        { status: err.statusCode }
      );
    }
    return NextResponse.json(
      {
        ok: false,
        code: 'UPSTREAM_BUSY',
        error: 'স্ক্যান করার সময় একটি ত্রুটি হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।',
        debug: err instanceof Error ? err.message.slice(0, 200) : 'Unknown error',
      },
      { status: 500 }
    );
  }
}
