import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { BD_DOC_JSON_SCHEMA, BD_DOC_SYSTEM_INSTRUCTION } from './gemini-schema';
import {
  normalizeDob,
  normalizeExtractedData,
  normalizeIdNumber,
  type ExtractedPersonData,
} from './normalize-bd-doc';

const RawExtractionSchema = z.object({
  documentType: z
    .enum(['NID', 'BIRTH_CERT_DIGITAL', 'BIRTH_CERT_OLD', 'UNKNOWN'])
    .default('UNKNOWN'),
  banglaName: z.string().default(''),
  englishName: z.string().default(''),
  isEnglishNameGenerated: z.boolean().default(false),
  fatherName: z.string().default(''),
  motherName: z.string().default(''),
  dob: z.string().default(''),
  idNumber: z.string().default(''),
});

export type RawExtractionResult = z.infer<typeof RawExtractionSchema>;

export type ApiErrorCode =
  | 'INVALID_KEY'
  | 'QUOTA_EXCEEDED'
  | 'UPSTREAM_BUSY'
  | 'UNREADABLE'
  | 'PARSE_ERROR'
  | 'MISSING_KEY'
  | 'BAD_REQUEST'
  | 'UNAUTHORIZED';

export interface ScanExtractionResult {
  data: ExtractedPersonData;
  meta: {
    elapsedMs: number;
    modelUsed: string;
    keyIndexUsed: number;
    deepScan: boolean;
  };
}

export class AiProviderError extends Error {
  public readonly statusCode: number;
  public readonly code: ApiErrorCode;
  public readonly debug: string;

  constructor(
    message: string,
    statusCode: number,
    code: ApiErrorCode,
    debug = ''
  ) {
    super(message);
    this.name = 'AiProviderError';
    this.statusCode = statusCode;
    this.code = code;
    this.debug = debug;
  }
}

// Non-deprecated Gemini models verified against @google/genai v3.8+
// (gemini-2.5-* and gemini-2.0-* return 404 for new keys and are deprecated)
const FAST_MODEL_CASCADE = [
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
] as const;

const DEEP_MODEL_CASCADE = [
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
] as const;

export function collectGeminiKeys(): string[] {
  const multi = (process.env.GEMINI_API_KEYS ?? '')
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);
  const single = (process.env.GEMINI_API_KEY ?? '').trim();
  if (single && !multi.includes(single)) {
    multi.push(single);
  }
  return multi;
}

export function classifyProviderError(err: unknown): {
  status: number;
  kind: 'auth' | 'quota' | 'transient' | 'not_found' | 'parse' | 'other';
  detail: string;
} {
  const status =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : err instanceof AiProviderError
        ? err.statusCode
        : 0;

  const rawMsg = err instanceof Error ? err.message : String(err);
  const msg = rawMsg.toLowerCase();
  const detail = rawMsg.replace(/\s+/g, ' ').slice(0, 260);

  if (
    status === 401 ||
    status === 403 ||
    msg.includes('api_key_invalid') ||
    msg.includes('api key not valid') ||
    msg.includes('permission_denied')
  ) {
    return { status: 401, kind: 'auth', detail };
  }

  if (
    status === 429 ||
    msg.includes('resource_exhausted') ||
    msg.includes('rate limit') ||
    msg.includes('quota')
  ) {
    return { status: 429, kind: 'quota', detail };
  }

  if (status === 404 || msg.includes('not found') || msg.includes('no longer available')) {
    return { status: 404, kind: 'not_found', detail };
  }

  if (
    [408, 500, 502, 503, 504].includes(status) ||
    msg.includes('503') ||
    msg.includes('high demand') ||
    msg.includes('timeout') ||
    msg.includes('aborted') ||
    msg.includes('temporarily unavailable')
  ) {
    return { status: status || 503, kind: 'transient', detail };
  }

  if (err instanceof AiProviderError && err.code === 'PARSE_ERROR') {
    return { status: 502, kind: 'parse', detail: err.debug || detail };
  }

  return { status: status || 500, kind: 'other', detail };
}

/**
 * Parses model JSON output safely, recovering from markdown fences or minor truncation.
 */
export function parseGeminiJsonSafe(rawText: string): RawExtractionResult {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return RawExtractionSchema.parse(JSON.parse(cleaned));
  } catch {
    // Attempt recovery if JSON was truncated mid-stream or wrapped with extra prose
    const start = cleaned.indexOf('{');
    if (start >= 0) {
      let candidate = cleaned.slice(start);
      const end = candidate.lastIndexOf('}');
      if (end > 0) {
        candidate = candidate.slice(0, end + 1);
      } else {
        // Close open string/object if truncated
        const quoteCount = (candidate.match(/(?<!\\)"/g) || []).length;
        if (quoteCount % 2 === 1) candidate += '"';
        candidate = candidate.replace(/,\s*$/, '') + '}';
      }
      try {
        return RawExtractionSchema.parse(JSON.parse(candidate));
      } catch {
        // Fallback: regex extract any completed string fields from truncated JSON
        const pick = (key: string) => {
          const m = cleaned.match(new RegExp(`"${key}"\\s*:\\s*"([^"]*)"`));
          return m ? m[1] : '';
        };
        const recovered: Record<string, unknown> = {
          documentType: ['NID', 'BIRTH_CERT_DIGITAL', 'BIRTH_CERT_OLD', 'UNKNOWN'].includes(
            pick('documentType')
          )
            ? pick('documentType')
            : 'UNKNOWN',
          banglaName: pick('banglaName'),
          englishName: pick('englishName'),
          isEnglishNameGenerated: /"isEnglishNameGenerated"\s*:\s*true/.test(cleaned),
          fatherName: pick('fatherName'),
          motherName: pick('motherName'),
          dob: pick('dob'),
          idNumber: pick('idNumber'),
        };
        if (
          recovered.banglaName ||
          recovered.englishName ||
          recovered.idNumber ||
          recovered.dob
        ) {
          return RawExtractionSchema.parse(recovered);
        }
      }
    }
    throw new AiProviderError(
      'AI থেকে প্রাপ্ত তথ্য সঠিকভাবে পড়া যায়নি (JSON ত্রুটি)।',
      502,
      'PARSE_ERROR',
      cleaned.slice(0, 220)
    );
  }
}

async function runGeminiInteraction(
  apiKey: string,
  model: string,
  base64Image: string,
  mimeType: string,
  deepScan: boolean
): Promise<RawExtractionResult> {
  const ai = new GoogleGenAI({ apiKey, apiVersion: 'v1beta' });
  const thinkingLevel = deepScan ? 'medium' : 'low';
  const timeoutMs = deepScan ? 18000 : 12000;

  const interaction = await ai.interactions.create(
    {
      model,
      store: false,
      system_instruction: BD_DOC_SYSTEM_INSTRUCTION,
      generation_config: {
        thinking_level: thinkingLevel,
        // Use >=32768 to prevent Bengali UTF-8 + thinking token truncation
        max_output_tokens: 32768,
      },
      input: [
        {
          type: 'text',
          text: 'Extract JSON.',
        },
        {
          type: 'image',
          data: base64Image,
          mime_type: mimeType,
          ...(deepScan ? { resolution: 'high' as const } : {}),
        },
      ],
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: BD_DOC_JSON_SCHEMA as unknown as Record<string, unknown>,
      },
    },
    { timeout: timeoutMs, maxRetries: 0 }
  );

  const text = interaction.output_text;
  if (!text) {
    throw new AiProviderError(
      'ডকুমেন্ট থেকে কোনো টেক্সট পাওয়া যায়নি।',
      422,
      'UNREADABLE',
      `${model}: empty output_text`
    );
  }

  return parseGeminiJsonSafe(text);
}

async function runOpenRouterFallback(
  base64Image: string,
  mimeType: string
): Promise<RawExtractionResult | null> {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) return null;

  const model =
    process.env.OPENROUTER_MODEL?.trim() || 'google/gemma-3-27b-it:free';
  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      max_tokens: 1536,
      messages: [
        { role: 'system', content: BD_DOC_SYSTEM_INSTRUCTION },
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: 'Extract JSON matching: documentType, banglaName, englishName, isEnglishNameGenerated, fatherName, motherName, dob, idNumber.',
            },
            {
              type: 'image_url',
              image_url: {
                url: `data:${mimeType};base64,${base64Image}`,
              },
            },
          ],
        },
      ],
    }),
  });

  if (!response.ok) return null;
  const json = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = json.choices?.[0]?.message?.content;
  if (!content) return null;

  return parseGeminiJsonSafe(content);
}

async function runOcrSpaceBackup(
  base64Image: string,
  mimeType: string
): Promise<RawExtractionResult | null> {
  const ocrKey = process.env.OCR_SPACE_API_KEY?.trim();
  if (!ocrKey) return null;

  const form = new FormData();
  form.append('apikey', ocrKey);
  form.append('OCREngine', '2');
  form.append('language', 'eng');
  form.append('base64Image', `data:${mimeType};base64,${base64Image}`);

  const res = await fetch('https://api.ocr.space/parse/image', {
    method: 'POST',
    body: form,
  });

  if (!res.ok) return null;
  const json = (await res.json()) as {
    IsErroredOnProcessing?: boolean;
    ParsedResults?: Array<{ ParsedText?: string }>;
  };
  if (json.IsErroredOnProcessing) return null;

  const text = json.ParsedResults?.[0]?.ParsedText ?? '';
  if (!text.trim()) return null;

  const digitsOnlyCandidates = text.match(/\b\d[\d\s]{8,20}\d\b/g) ?? [];
  const idMatch =
    digitsOnlyCandidates
      .map((s) => normalizeIdNumber(s))
      .find((d) => [10, 13, 17].includes(d.length)) ?? '';

  const dobMatch =
    text.match(
      /\b(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4}|\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{4})\b/i
    )?.[1] ?? '';

  const nameMatch = text.match(/Name\s*[:\-]?\s*([A-Z][A-Z.\s]{2,40})/i)?.[1]?.trim() ?? '';

  if (!idMatch && !dobMatch && !nameMatch) return null;

  return {
    documentType: idMatch.length === 17 && !/^\d{3}\s/.test(text) ? 'BIRTH_CERT_DIGITAL' : 'NID',
    banglaName: '',
    englishName: nameMatch,
    isEnglishNameGenerated: false,
    fatherName: '',
    motherName: '',
    dob: dobMatch ? normalizeDob(dobMatch) : '',
    idNumber: idMatch,
  };
}

async function runOpenAiCompatibleFallback(
  base64Image: string,
  mimeType: string
): Promise<RawExtractionResult | null> {
  const baseUrl = process.env.FALLBACK_API_BASE_URL?.trim();
  const apiKey = process.env.FALLBACK_API_KEY?.trim();
  if (!baseUrl || !apiKey) return null;

  const model = process.env.FALLBACK_MODEL?.trim() || 'gemini-4-hydrogen';
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      max_tokens: 1536,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: BD_DOC_SYSTEM_INSTRUCTION },
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: 'Extract JSON matching: documentType, banglaName, englishName, isEnglishNameGenerated, fatherName, motherName, dob, idNumber.',
            },
            {
              type: 'image_url',
              image_url: {
                url: `data:${mimeType};base64,${base64Image}`,
              },
            },
          ],
        },
      ],
    }),
  });

  if (!response.ok) return null;
  const json = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = json.choices?.[0]?.message?.content;
  if (!content) return null;

  return parseGeminiJsonSafe(content);
}

export async function extractBdDocumentWithAi(
  base64Image: string,
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp',
  options: { padZero?: boolean; deepScan?: boolean } = {}
): Promise<ScanExtractionResult> {
  const t0 = Date.now();
  const padZero = options.padZero ?? true;
  const deepScan = options.deepScan ?? false;

  const keys = collectGeminiKeys();
  if (keys.length === 0) {
    throw new AiProviderError(
      'সার্ভারে GEMINI_API_KEY বা GEMINI_API_KEYS কনফিগার করা নেই।',
      500,
      'MISSING_KEY',
      'No GEMINI_API_KEY or GEMINI_API_KEYS set in server environment.'
    );
  }

  const models = deepScan ? DEEP_MODEL_CASCADE : FAST_MODEL_CASCADE;
  const failureNotes: string[] = [];
  let sawQuota = false;
  let sawAuthOnly = true;

  for (let keyIndex = 0; keyIndex < keys.length; keyIndex += 1) {
    const apiKey = keys[keyIndex];

    for (const model of models) {
      try {
        const raw = await runGeminiInteraction(
          apiKey,
          model,
          base64Image,
          mimeType,
          deepScan
        );
        const normalized = normalizeExtractedData(raw, padZero);

        const isAllCoreEmpty =
          !normalized.banglaName &&
          !normalized.englishName &&
          !normalized.idNumber &&
          !normalized.dob;

        if (isAllCoreEmpty) {
          throw new AiProviderError(
            'ছবি থেকে নাম, জন্ম তারিখ বা আইডি নম্বর পড়া যায়নি। অনুগ্রহ করে আরও স্পষ্ট ছবি দিন অথবা অফলাইন স্ক্যান ব্যবহার করুন।',
            422,
            'UNREADABLE',
            `model=${model} key#${keyIndex + 1} returned all empty core fields`
          );
        }

        return {
          data: normalized,
          meta: {
            elapsedMs: Date.now() - t0,
            modelUsed: model,
            keyIndexUsed: keyIndex + 1,
            deepScan,
          },
        };
      } catch (err) {
        if (err instanceof AiProviderError && err.code === 'UNREADABLE') {
          throw err;
        }
        const info = classifyProviderError(err);
        failureNotes.push(`key#${keyIndex + 1}/${model}:${info.status}(${info.detail.slice(0, 90)})`);

        if (info.kind === 'auth') {
          // Bad key: skip remaining models for this key immediately
          break;
        }

        sawAuthOnly = false;
        if (info.kind === 'quota') {
          sawQuota = true;
        }
      }
    }
  }

  // Optional Free Cloud Backup 1: OpenRouter free vision model
  try {
    const openRouterBackup = await runOpenRouterFallback(base64Image, mimeType);
    if (openRouterBackup) {
      return {
        data: normalizeExtractedData(openRouterBackup, padZero),
        meta: {
          elapsedMs: Date.now() - t0,
          modelUsed: process.env.OPENROUTER_MODEL?.trim() || 'openrouter-free',
          keyIndexUsed: 0,
          deepScan,
        },
      };
    }
  } catch (err) {
    failureNotes.push(`openrouter:${err instanceof Error ? err.message.slice(0, 60) : 'err'}`);
  }

  // Optional Free Cloud Backup 2: OCR.space
  try {
    const ocrBackup = await runOcrSpaceBackup(base64Image, mimeType);
    if (ocrBackup) {
      return {
        data: normalizeExtractedData(ocrBackup, padZero),
        meta: {
          elapsedMs: Date.now() - t0,
          modelUsed: 'ocr-space-backup',
          keyIndexUsed: 0,
          deepScan: false,
        },
      };
    }
  } catch (err) {
    failureNotes.push(`ocr-space:${err instanceof Error ? err.message.slice(0, 60) : 'err'}`);
  }

  // Optional OpenAI-compatible fallback
  try {
    const oaiBackup = await runOpenAiCompatibleFallback(base64Image, mimeType);
    if (oaiBackup) {
      return {
        data: normalizeExtractedData(oaiBackup, padZero),
        meta: {
          elapsedMs: Date.now() - t0,
          modelUsed: process.env.FALLBACK_MODEL?.trim() || 'fallback',
          keyIndexUsed: 0,
          deepScan: false,
        },
      };
    }
  } catch (err) {
    failureNotes.push(`oai-fallback:${err instanceof Error ? err.message.slice(0, 60) : 'err'}`);
  }

  const debugSummary = failureNotes.join(' | ').slice(0, 450);

  if (sawAuthOnly) {
    throw new AiProviderError(
      'Gemini API কী সঠিক নয় বা এই প্ল্যাটফর্মে অনুমোদিত নয়। অনুগ্রহ করে Google AI Studio (aistudio.google.com/apikey) থেকে একটি "AIza..." কী যোগ করুন অথবা নিচের অফলাইন স্ক্যান ব্যবহার করুন।',
      401,
      'INVALID_KEY',
      debugSummary
    );
  }

  if (sawQuota) {
    throw new AiProviderError(
      'ফ্রি API কোটা আপাতত শেষ হয়েছে। অনুগ্রহ করে নতুন API কী যোগ করুন অথবা নিচের "অফলাইন স্ক্যান" ব্যবহার করুন।',
      429,
      'QUOTA_EXCEEDED',
      debugSummary
    );
  }

  throw new AiProviderError(
    'AI সার্ভার থেকে উত্তর পাওয়া যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন অথবা নিচের "অফলাইন স্ক্যান" ব্যবহার করুন।',
    502,
    'UPSTREAM_BUSY',
    debugSummary
  );
}
