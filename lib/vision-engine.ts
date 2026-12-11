import { GoogleGenAI, MediaResolution, ThinkingLevel } from '@google/genai';
import { z } from 'zod';
import { extractWithGoogleCloudVision } from './cloud-vision';
import {
  buildGroundedPrompt,
  buildVisionPrompt,
  buildVisionSchema,
} from './gemini-schema';
import {
  normalizeDob,
  normalizeExtractedData,
  normalizeIdNumber,
  type ExtractedPersonData,
} from './normalize-bd-doc';

export { buildGroundedPrompt, buildVisionPrompt, buildVisionSchema };

const RawExtractionSchema = z.object({
  documentType: z
    .enum(['NID', 'BIRTH_CERT_DIGITAL', 'BIRTH_CERT_OLD', 'UNKNOWN'])
    .default('UNKNOWN'),
  unionName: z.string().optional().default(''),
  banglaName: z.string().default(''),
  englishName: z.string().default(''),
  isEnglishNameGenerated: z.boolean().default(false),
  fatherNameBangla: z.string().default(''),
  fatherNameEnglish: z.string().optional().default(''),
  isFatherEnglishGenerated: z.boolean().optional().default(false),
  motherNameBangla: z.string().default(''),
  motherNameEnglish: z.string().optional().default(''),
  isMotherEnglishGenerated: z.boolean().optional().default(false),
  dob: z.string().default(''),
  boxedDigitsSpaced: z.string().optional().default(''),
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
    includeParentEnglish: boolean;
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

export const CASCADE_DEADLINE_MS = 22_000;
const MIN_REMAINING_BUDGET_MS = 2_500;
const MAX_TRANSIENT_ATTEMPTS = 3;
const AUTH_COOLDOWN_MS = 300_000; // 5 minutes
const QUOTA_COOLDOWN_MS = 60_000; // 60 seconds
const NOT_FOUND_COOLDOWN_MS = 1_800_000; // 30 minutes

// Per-key and per-(key,model) circuit breaker
const cooldownUntil = new Map<string, number>();

export function clearProviderCooldowns() {
  cooldownUntil.clear();
}

function isCoolingDown(id: string): boolean {
  const until = cooldownUntil.get(id);
  if (!until) return false;
  if (Date.now() > until) {
    cooldownUntil.delete(id);
    return false;
  }
  return true;
}

function markCooldown(id: string, ms: number) {
  cooldownUntil.set(id, Date.now() + ms);
}

export const FAST_MODEL_CASCADE = [
  'gemini-3-flash-preview',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
] as const;

export const DEEP_MODEL_CASCADE = [
  'gemini-3-flash-preview',
  'gemini-2.5-flash',
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
  'gemini-2.5-flash-lite',
] as const;

export function buildThinkingConfig(
  model: string,
  deepMode: boolean
): { thinkingBudget: number } | { thinkingLevel: ThinkingLevel } {
  if (model.startsWith('gemini-2.5')) {
    return { thinkingBudget: deepMode ? 512 : 0 };
  }
  return {
    thinkingLevel: deepMode ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW,
  };
}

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
  const detail = rawMsg.replace(/\s+/g, ' ').slice(0, 220);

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

  if (
    status === 404 ||
    msg.includes('not found') ||
    msg.includes('not_found') ||
    msg.includes('no longer available')
  ) {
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
    const start = cleaned.indexOf('{');
    if (start >= 0) {
      let candidate = cleaned.slice(start);
      const end = candidate.lastIndexOf('}');
      if (end > 0) {
        candidate = candidate.slice(0, end + 1);
      } else {
        const quoteCount = (candidate.match(/(?<!\\)"/g) || []).length;
        if (quoteCount % 2 === 1) candidate += '"';
        candidate = candidate.replace(/,\s*$/, '') + '}';
      }
      try {
        return RawExtractionSchema.parse(JSON.parse(candidate));
      } catch {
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
          unionName: pick('unionName'),
          banglaName: pick('banglaName'),
          englishName: pick('englishName'),
          isEnglishNameGenerated: /"isEnglishNameGenerated"\s*:\s*true/.test(cleaned),
          fatherNameBangla: pick('fatherNameBangla') || pick('fatherName'),
          fatherNameEnglish: pick('fatherNameEnglish'),
          isFatherEnglishGenerated: /"isFatherEnglishGenerated"\s*:\s*true/.test(cleaned),
          motherNameBangla: pick('motherNameBangla') || pick('motherName'),
          motherNameEnglish: pick('motherNameEnglish'),
          isMotherEnglishGenerated: /"isMotherEnglishGenerated"\s*:\s*true/.test(cleaned),
          dob: pick('dob'),
          boxedDigitsSpaced: pick('boxedDigitsSpaced'),
          idNumber: pick('idNumber'),
        };
        if (
          recovered.banglaName ||
          recovered.englishName ||
          recovered.idNumber ||
          recovered.boxedDigitsSpaced ||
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

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`REQUEST_TIMEOUT_${ms}MS`)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function runGeminiGenerateContent(
  apiKey: string,
  model: string,
  base64Image: string,
  mimeType: string,
  deepMode: boolean,
  includeParentEnglish: boolean,
  timeoutMs: number
): Promise<RawExtractionResult> {
  const ai = new GoogleGenAI({ apiKey });

  const res = await withTimeout(
    ai.models.generateContent({
      model,
      contents: [
        {
          role: 'user',
          parts: [
            { inlineData: { data: base64Image, mimeType } },
            { text: buildGroundedPrompt(includeParentEnglish) },
          ],
        },
      ],
      config: {
        temperature: 0,
        maxOutputTokens: includeParentEnglish ? 768 : 480,
        responseMimeType: 'application/json',
        responseSchema: buildVisionSchema(includeParentEnglish) as unknown as Record<
          string,
          unknown
        >,
        mediaResolution: MediaResolution.MEDIA_RESOLUTION_HIGH,
        thinkingConfig: buildThinkingConfig(model, deepMode),
      },
    }),
    timeoutMs
  );

  const text = res.text ?? '';
  if (!text.trim()) {
    throw new AiProviderError(
      'ডকুমেন্ট থেকে কোনো টেক্সট পাওয়া যায়নি।',
      422,
      'UNREADABLE',
      `${model}: empty text`
    );
  }

  return parseGeminiJsonSafe(text);
}

async function runOpenRouterFallback(
  base64Image: string,
  mimeType: string,
  includeParentEnglish: boolean,
  timeoutMs: number
): Promise<RawExtractionResult | null> {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) return null;

  const model =
    process.env.OPENROUTER_MODEL?.trim() || 'google/gemma-3-27b-it:free';
  const promptText = buildGroundedPrompt(includeParentEnglish);
  const response = await withTimeout(
    fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: includeParentEnglish ? 768 : 480,
        messages: [
          { role: 'system', content: promptText },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: includeParentEnglish
                  ? 'Extract JSON with documentType, unionName, banglaName, englishName, isEnglishNameGenerated, fatherNameBangla, fatherNameEnglish, isFatherEnglishGenerated, motherNameBangla, motherNameEnglish, isMotherEnglishGenerated, dob, boxedDigitsSpaced, idNumber.'
                  : 'Extract JSON with documentType, unionName, banglaName, englishName, isEnglishNameGenerated, fatherNameBangla, motherNameBangla, dob, boxedDigitsSpaced, idNumber.',
              },
              {
                type: 'image_url',
                image_url: { url: `data:${mimeType};base64,${base64Image}` },
              },
            ],
          },
        ],
      }),
    }),
    timeoutMs
  );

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
  mimeType: string,
  timeoutMs: number
): Promise<RawExtractionResult | null> {
  const ocrKey = process.env.OCR_SPACE_API_KEY?.trim();
  if (!ocrKey) return null;

  const form = new FormData();
  form.append('apikey', ocrKey);
  form.append('OCREngine', '2');
  form.append('language', 'eng');
  form.append('base64Image', `data:${mimeType};base64,${base64Image}`);

  const res = await withTimeout(
    fetch('https://api.ocr.space/parse/image', {
      method: 'POST',
      body: form,
    }),
    timeoutMs
  );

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
    unionName: /বেগমপুর|begampur/i.test(text) ? 'Begampur Union Parishad' : '',
    banglaName: '',
    englishName: nameMatch,
    isEnglishNameGenerated: false,
    fatherNameBangla: '',
    fatherNameEnglish: '',
    isFatherEnglishGenerated: false,
    motherNameBangla: '',
    motherNameEnglish: '',
    isMotherEnglishGenerated: false,
    dob: dobMatch ? normalizeDob(dobMatch) : '',
    boxedDigitsSpaced: '',
    idNumber: idMatch,
  };
}

async function runOpenAiCompatibleFallback(
  base64Image: string,
  mimeType: string,
  includeParentEnglish: boolean,
  timeoutMs: number
): Promise<RawExtractionResult | null> {
  const baseUrl = process.env.FALLBACK_API_BASE_URL?.trim();
  const apiKey = process.env.FALLBACK_API_KEY?.trim();
  if (!baseUrl || !apiKey) return null;

  const model = process.env.FALLBACK_MODEL?.trim() || 'gemini-4-hydrogen';
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const response = await withTimeout(
    fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: includeParentEnglish ? 768 : 480,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: buildGroundedPrompt(includeParentEnglish) },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: 'Extract JSON matching schema including boxedDigitsSpaced.',
              },
              {
                type: 'image_url',
                image_url: { url: `data:${mimeType};base64,${base64Image}` },
              },
            ],
          },
        ],
      }),
    }),
    timeoutMs
  );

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
  options: {
    padZero?: boolean;
    deepScan?: boolean;
    includeParentEnglish?: boolean;
  } = {}
): Promise<ScanExtractionResult> {
  const t0 = Date.now();
  const padZero = options.padZero ?? true;
  const deepMode = options.deepScan ?? false;
  const includeParentEnglish = options.includeParentEnglish ?? false;

  const remainingBudget = () => CASCADE_DEADLINE_MS - (Date.now() - t0);

  // Optional Google Lens engine (Cloud Vision DOCUMENT_TEXT_DETECTION)
  try {
    const visionResult = await extractWithGoogleCloudVision(
      base64Image,
      padZero,
      includeParentEnglish
    );
    if (visionResult) {
      return {
        data: visionResult.data,
        meta: {
          elapsedMs: visionResult.elapsedMs,
          modelUsed: 'google-cloud-vision',
          keyIndexUsed: 0,
          deepScan: deepMode,
          includeParentEnglish,
        },
      };
    }
  } catch {
    // Seamlessly fall through to Gemini MEDIA_RESOLUTION_HIGH
  }

  const keys = collectGeminiKeys();
  if (keys.length === 0) {
    throw new AiProviderError(
      'সার্ভারে GEMINI_API_KEY বা GEMINI_API_KEYS কনফিগার করা নেই।',
      500,
      'MISSING_KEY',
      'No GEMINI_API_KEY or GEMINI_API_KEYS set in server environment.'
    );
  }

  const models = deepMode ? DEEP_MODEL_CASCADE : FAST_MODEL_CASCADE;
  const failureNotes: string[] = [];
  let sawQuota = false;
  let sawAuthOnly = true;
  let transientAttempts = 0;

  for (
    let keyIndex = 0;
    keyIndex < keys.length && transientAttempts < MAX_TRANSIENT_ATTEMPTS;
    keyIndex += 1
  ) {
    const keyTag = `key:${keyIndex}`;
    if (isCoolingDown(keyTag)) continue;
    const apiKey = keys[keyIndex];

    for (const model of models) {
      if (transientAttempts >= MAX_TRANSIENT_ATTEMPTS) break;

      const remainingMs = remainingBudget();
      if (remainingMs < MIN_REMAINING_BUDGET_MS) {
        failureNotes.push(`deadline(${remainingMs}ms)`);
        break;
      }

      const pairTag = `${keyTag}:${model}`;
      if (isCoolingDown(pairTag)) continue;

      const attemptTimeoutMs = Math.min(deepMode ? 20_000 : 14_000, remainingMs);

      try {
        const raw = await runGeminiGenerateContent(
          apiKey,
          model,
          base64Image,
          mimeType,
          deepMode,
          includeParentEnglish,
          attemptTimeoutMs
        );
        const normalized = normalizeExtractedData(raw, {
          padZero,
          includeParentEnglish,
        });

        const isAllCoreEmpty =
          !normalized.banglaName &&
          !normalized.englishName &&
          !normalized.idNumber &&
          !normalized.dob;

        if (isAllCoreEmpty) {
          throw new AiProviderError(
            'ছবি থেকে নাম, জন্ম তারিখ বা আইডি নম্বর পড়া যায়নি। অনুগ্রহ করে ছবিটি ক্রপ করে আবার চেষ্টা করুন অথবা গভীর স্ক্যান ব্যবহার করুন।',
            422,
            'UNREADABLE',
            `model=${model} key#${keyIndex + 1} returned empty core fields`
          );
        }

        return {
          data: normalized,
          meta: {
            elapsedMs: Date.now() - t0,
            modelUsed: model,
            keyIndexUsed: keyIndex + 1,
            deepScan: deepMode,
            includeParentEnglish,
          },
        };
      } catch (err) {
        if (err instanceof AiProviderError && err.code === 'UNREADABLE') {
          throw err;
        }
        const info = classifyProviderError(err);
        failureNotes.push(`k${keyIndex + 1}/${model}:${info.status}(${info.detail.slice(0, 90)})`);

        if (info.kind === 'auth') {
          markCooldown(keyTag, AUTH_COOLDOWN_MS);
          break; // Does NOT consume transientAttempts
        }

        sawAuthOnly = false;

        if (info.kind === 'not_found') {
          markCooldown(pairTag, NOT_FOUND_COOLDOWN_MS);
          continue; // Does NOT consume transientAttempts
        }

        transientAttempts += 1;

        if (info.kind === 'quota') {
          sawQuota = true;
          markCooldown(pairTag, QUOTA_COOLDOWN_MS);
        }
      }
    }

    if (remainingBudget() < MIN_REMAINING_BUDGET_MS) {
      break;
    }
  }

  // Fallback chain: OpenRouter -> OCR.space -> Custom OpenAI endpoint (only while deadline budget >= 2500ms)
  if (remainingBudget() >= MIN_REMAINING_BUDGET_MS) {
    try {
      const openRouterBackup = await runOpenRouterFallback(
        base64Image,
        mimeType,
        includeParentEnglish,
        remainingBudget()
      );
      if (openRouterBackup) {
        return {
          data: normalizeExtractedData(openRouterBackup, {
            padZero,
            includeParentEnglish,
          }),
          meta: {
            elapsedMs: Date.now() - t0,
            modelUsed: process.env.OPENROUTER_MODEL?.trim() || 'openrouter-free',
            keyIndexUsed: 0,
            deepScan: deepMode,
            includeParentEnglish,
          },
        };
      }
    } catch (err) {
      failureNotes.push(`openrouter:${err instanceof Error ? err.message.slice(0, 60) : 'err'}`);
    }
  }

  if (remainingBudget() >= MIN_REMAINING_BUDGET_MS) {
    try {
      const ocrBackup = await runOcrSpaceBackup(base64Image, mimeType, remainingBudget());
      if (ocrBackup) {
        return {
          data: normalizeExtractedData(ocrBackup, {
            padZero,
            includeParentEnglish,
          }),
          meta: {
            elapsedMs: Date.now() - t0,
            modelUsed: 'ocr-space-backup',
            keyIndexUsed: 0,
            deepScan: false,
            includeParentEnglish,
          },
        };
      }
    } catch (err) {
      failureNotes.push(`ocr-space:${err instanceof Error ? err.message.slice(0, 60) : 'err'}`);
    }
  }

  if (remainingBudget() >= MIN_REMAINING_BUDGET_MS) {
    try {
      const oaiBackup = await runOpenAiCompatibleFallback(
        base64Image,
        mimeType,
        includeParentEnglish,
        remainingBudget()
      );
      if (oaiBackup) {
        return {
          data: normalizeExtractedData(oaiBackup, {
            padZero,
            includeParentEnglish,
          }),
          meta: {
            elapsedMs: Date.now() - t0,
            modelUsed: process.env.FALLBACK_MODEL?.trim() || 'fallback',
            keyIndexUsed: 0,
            deepScan: false,
            includeParentEnglish,
          },
        };
      }
    } catch (err) {
      failureNotes.push(`oai-fallback:${err instanceof Error ? err.message.slice(0, 60) : 'err'}`);
    }
  }

  const debugSummary =
    failureNotes.join(' | ').slice(0, 450) || 'All configured keys/models are cooling down.';

  if (sawAuthOnly && failureNotes.length > 0) {
    throw new AiProviderError(
      'Gemini API কী সঠিক নয় বা অনুমোদিত নয়। অনুগ্রহ করে সার্ভারের API কী যাচাই করে আবার চেষ্টা করুন।',
      401,
      'INVALID_KEY',
      debugSummary
    );
  }

  if (sawQuota) {
    throw new AiProviderError(
      'ফ্রি API কোটা আপাতত শেষ হয়েছে। কয়েক সেকেন্ড পর আবার চেষ্টা করুন অথবা গভীর স্ক্যান ব্যবহার করুন।',
      429,
      'QUOTA_EXCEEDED',
      debugSummary
    );
  }

  throw new AiProviderError(
    'AI সার্ভার থেকে দ্রুত উত্তর পাওয়া যায়নি। ছবিটি আরও পরিষ্কারভাবে ক্রপ করে আবার চেষ্টা করুন বা গভীর স্ক্যান চালান।',
    502,
    'UPSTREAM_BUSY',
    debugSummary
  );
}
