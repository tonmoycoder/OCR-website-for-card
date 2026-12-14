import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { redactSecrets } from '@/lib/api-keys';
import {
  AiProviderError,
  extractBdDocumentWithAi,
  type ApiErrorCode,
  type ScanDebugInfo,
  type ScanProviderPreference,
} from '@/lib/vision-engine';
import { isRequestAuthorized } from '@/lib/pin-auth';

// Closest Vercel region to Bangladesh
export const preferredRegion = 'sin1';
export const maxDuration = 30;

const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
type AllowedMimeType = (typeof ALLOWED_MIME_TYPES)[number];

const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4MB

const ProviderSchema = z.enum(['auto', 'gemini', 'sarvam']);

const JsonScanSchema = z.object({
  imageBase64: z.string().min(10, 'ছবির ডেটা খালি।'),
  mimeType: z.enum(ALLOWED_MIME_TYPES),
  padZero: z.boolean().optional().default(true),
  deepScan: z.boolean().optional().default(false),
  deepMode: z.boolean().optional().default(false),
  includeParentEnglish: z.boolean().optional().default(false),
  provider: ProviderSchema.optional().default('auto'),
});

function isAllowedMime(mime: string): mime is AllowedMimeType {
  return (ALLOWED_MIME_TYPES as readonly string[]).includes(mime);
}

function errorResponse(
  httpStatus: number,
  code: ApiErrorCode,
  error: string,
  debug: string,
  debugInfo?: ScanDebugInfo
) {
  const safeDebug = redactSecrets(debug);
  const safeDebugInfo: ScanDebugInfo = debugInfo
    ? {
        ...debugInfo,
        errors: debugInfo.errors.map((e) => ({
          ...e,
          detail: redactSecrets(e.detail),
        })),
      }
    : {
        providersTried: [],
        keysTried: [],
        httpStatus,
        errors: [
          {
            provider: 'fallback',
            httpStatus,
            detail: safeDebug || error,
          },
        ],
      };

  return NextResponse.json(
    {
      ok: false,
      code,
      httpStatus,
      error,
      debug: safeDebug,
      debugInfo: {
        ...safeDebugInfo,
        httpStatus: safeDebugInfo.httpStatus ?? httpStatus,
      },
    },
    { status: httpStatus }
  );
}

export async function POST(req: NextRequest) {
  if (!isRequestAuthorized(req)) {
    return errorResponse(
      401,
      'UNAUTHORIZED',
      'অনুমতি নেই। অনুগ্রহ করে আগে পিন দিয়ে আনলক করুন।',
      'Missing or invalid PIN session cookie'
    );
  }

  try {
    const contentType = req.headers.get('content-type') || '';
    let base64 = '';
    let mimeType: AllowedMimeType = 'image/jpeg';
    let padZero = true;
    let deepScan = false;
    let includeParentEnglish = false;
    let provider: ScanProviderPreference = 'auto';

    if (contentType.includes('multipart/form-data')) {
      const form = await req.formData();
      const uploaded = form.get('image') ?? form.get('file');
      const padRaw = form.get('padZero');
      const deepRaw = form.get('deepMode') ?? form.get('deepScan');
      const parentEnRaw = form.get('includeParentEnglish');
      const providerRaw = form.get('provider');

      if (typeof padRaw === 'string') {
        padZero = padRaw !== 'false';
      }
      if (typeof deepRaw === 'string') {
        deepScan = deepRaw === 'true';
      }
      if (typeof parentEnRaw === 'string') {
        includeParentEnglish = parentEnRaw === 'true';
      }
      if (typeof providerRaw === 'string' && providerRaw.trim() !== '') {
        const parsedProvider = ProviderSchema.safeParse(providerRaw.trim());
        if (!parsedProvider.success) {
          return errorResponse(
            400,
            'BAD_REQUEST',
            'অবৈধ AI প্রোভাইডার নির্বাচন করা হয়েছে (auto, gemini বা sarvam ব্যবহার করুন)।',
            `Invalid provider: ${providerRaw}`
          );
        }
        provider = parsedProvider.data;
      }

      if (!(uploaded instanceof File)) {
        return errorResponse(
          400,
          'BAD_REQUEST',
          'কোনো ছবি পাওয়া যায়নি। অনুগ্রহ করে আবার ছবি দিন।',
          'FormData missing image file'
        );
      }

      const detectedMime = uploaded.type || 'image/jpeg';
      if (!isAllowedMime(detectedMime)) {
        return errorResponse(
          400,
          'BAD_REQUEST',
          'শুধুমাত্র JPEG, PNG বা WebP ছবি সাপোর্টেড।',
          `Unsupported MIME: ${detectedMime}`
        );
      }

      if (uploaded.size === 0) {
        return errorResponse(
          400,
          'BAD_REQUEST',
          'খালি ছবি আপলোড করা হয়েছে। অনুগ্রহ করে একটি বৈধ ছবি দিন।',
          'Empty uploaded file (0 bytes)'
        );
      }

      if (uploaded.size > MAX_IMAGE_BYTES) {
        return errorResponse(
          413,
          'BAD_REQUEST',
          'ছবির আকার ৪ মেগাবাইটের বেশি হতে পারবে না।',
          `Size ${uploaded.size} > ${MAX_IMAGE_BYTES}`
        );
      }

      const buffer = Buffer.from(await uploaded.arrayBuffer());
      if (buffer.length === 0) {
        return errorResponse(
          400,
          'BAD_REQUEST',
          'খালি ছবি আপলোড করা হয়েছে। অনুগ্রহ করে একটি বৈধ ছবি দিন।',
          'Empty uploaded buffer (0 bytes)'
        );
      }
      base64 = buffer.toString('base64');
      mimeType = detectedMime;
    } else {
      let rawBody: unknown;
      try {
        rawBody = await req.json();
      } catch {
        return errorResponse(
          400,
          'BAD_REQUEST',
          'অনুরোধের JSON ফরম্যাট সঠিক নয়।',
          'Invalid JSON body'
        );
      }

      const parsed = JsonScanSchema.safeParse(rawBody);
      if (!parsed.success) {
        const hasProviderIssue = parsed.error.issues.some((i) =>
          i.path.includes('provider')
        );
        return errorResponse(
          400,
          'BAD_REQUEST',
          hasProviderIssue
            ? 'অবৈধ AI প্রোভাইডার নির্বাচন করা হয়েছে (auto, gemini বা sarvam ব্যবহার করুন)।'
            : 'ছবির ফরম্যাট সঠিক নয়। JPEG, PNG বা WebP ছবি দিন।',
          parsed.error.issues.map((i) => i.message).join('; ')
        );
      }

      base64 = parsed.data.imageBase64.replace(/^data:image\/\w+;base64,/, '');
      mimeType = parsed.data.mimeType;
      padZero = parsed.data.padZero;
      deepScan = parsed.data.deepMode || parsed.data.deepScan;
      includeParentEnglish = parsed.data.includeParentEnglish;
      provider = parsed.data.provider;

      const approxBytes = Math.ceil((base64.length * 3) / 4);
      if (approxBytes > MAX_IMAGE_BYTES) {
        return errorResponse(
          413,
          'BAD_REQUEST',
          'ছবির আকার ৪ মেগাবাইটের বেশি হতে পারবে না।',
          `Approx size ${approxBytes} > ${MAX_IMAGE_BYTES}`
        );
      }
    }

    const result = await extractBdDocumentWithAi(base64, mimeType, {
      padZero,
      deepScan,
      includeParentEnglish,
      provider,
    });

    return NextResponse.json({
      ok: true,
      data: result.data,
      meta: result.meta,
      modelUsed: result.meta.modelUsed,
    });
  } catch (err) {
    if (err instanceof AiProviderError) {
      return errorResponse(
        err.statusCode,
        err.code,
        err.message,
        err.debug,
        err.debugInfo
      );
    }
    return errorResponse(
      500,
      'UPSTREAM_BUSY',
      'স্ক্যান করার সময় একটি ত্রুটি হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।',
      err instanceof Error ? err.message.slice(0, 200) : 'Unknown error'
    );
  }
}
