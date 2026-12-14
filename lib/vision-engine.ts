import { callGeminiNativeRest, collectGeminiApiKeys, redactSecrets } from './api-keys';
import { extractWithGoogleCloudVision } from './cloud-vision';
import {
  buildGroundedPrompt,
  buildVisionPrompt,
  buildVisionSchema,
  RawExtractionSchema,
  tryParseRawExtractionJson,
  type RawExtractionResult,
} from './gemini-schema';
import {
  normalizeDob,
  normalizeExtractedData,
  normalizeIdNumber,
  type ExtractedPersonData,
} from './normalize-bd-doc';
import {
  extractWithSarvamVision,
  hasSarvamApiKey,
  structureOcrTextWithSarvam,
  transliterateWithSarvam,
} from './sarvam-ocr';

export {
  buildGroundedPrompt,
  buildVisionPrompt,
  buildVisionSchema,
  collectGeminiApiKeys,
  RawExtractionSchema,
  type RawExtractionResult,
};

// Backwards-compatible alias
export const collectGeminiKeys = collectGeminiApiKeys;

export type ScanProviderPreference = 'auto' | 'gemini' | 'sarvam';

export type ApiErrorCode =
  | 'INVALID_KEY'
  | 'QUOTA_EXCEEDED'
  | 'UPSTREAM_BUSY'
  | 'UNREADABLE'
  | 'PARSE_ERROR'
  | 'MISSING_KEY'
  | 'BAD_REQUEST'
  | 'UNAUTHORIZED';

export interface ProviderAttemptError {
  provider: 'gemini' | 'sarvam' | 'cloud-vision' | 'openrouter' | 'ocr-space' | 'fallback';
  model?: string;
  keyLabel?: string; // masked index only e.g. "key#1", never secret
  httpStatus?: number;
  detail: string;
  latencyMs?: number;
}

export interface ScanDebugInfo {
  providersTried: string[];
  keysTried: string[];
  httpStatus?: number;
  errors: ProviderAttemptError[];
}

export interface ScanExtractionResult {
  data: ExtractedPersonData;
  meta: {
    elapsedMs: number;
    providerUsed: 'gemini' | 'sarvam' | 'cloud-vision' | 'openrouter' | 'ocr-space' | 'fallback';
    modelUsed: string;
    keyIndexUsed: number;
    deepScan: boolean;
    includeParentEnglish: boolean;
    fallbackUsed?: boolean;
    debugInfo?: ScanDebugInfo;
  };
}

export class AiProviderError extends Error {
  public readonly statusCode: number;
  public readonly code: ApiErrorCode;
  public readonly debug: string;
  public readonly debugInfo?: ScanDebugInfo;

  constructor(
    message: string,
    statusCode: number,
    code: ApiErrorCode,
    debug = '',
    debugInfo?: ScanDebugInfo
  ) {
    super(message);
    this.name = 'AiProviderError';
    this.statusCode = statusCode;
    this.code = code;
    this.debug = redactSecrets(debug);
    this.debugInfo = debugInfo
      ? {
        ...debugInfo,
        errors: debugInfo.errors.map((e) => ({
          ...e,
          detail: redactSecrets(e.detail),
        })),
      }
      : undefined;
  }
}

export const CASCADE_DEADLINE_MS = 22_000;
const MIN_REMAINING_BUDGET_MS = 2_500;
const FAILOVER_RESERVE_MS = 6_000;
const MAX_TRANSIENT_ATTEMPTS = 3;
const MAX_OUTPUT_TOKENS = 4096;
const AUTH_COOLDOWN_MS = 300_000; // 5 minutes per key
const QUOTA_COOLDOWN_MS = 45_000; // 45 seconds per (key, model)
const NOT_FOUND_COOLDOWN_MS = 1_800_000; // 30 minutes per (key, model)

// Per-key and per-(key,model) circuit breaker + ULTRA_HIGH capability cache
const cooldownUntil = new Map<string, number>();
const ultraHighUnsupportedModels = new Set<string>();

export function clearProviderCooldowns() {
  cooldownUntil.clear();
  ultraHighUnsupportedModels.clear();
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
  'gemini-3.5-flash-lite',
  'gemini-3-flash-preview',
  'gemini-2.5-flash',
] as const;

export const DEEP_MODEL_CASCADE = [
  'gemini-3-flash-preview',
  'gemini-3.5-flash-lite',
  'gemini-2.5-pro',
  'gemini-2.5-flash',
] as const;

export function buildThinkingConfig(
  model: string,
  deepMode: boolean
): { thinkingBudget: number } | { thinkingLevel: 'MEDIUM' | 'HIGH' } {
  if (model.startsWith('gemini-2.5')) {
    return { thinkingBudget: deepMode ? 1024 : 512 };
  }
  return {
    thinkingLevel: deepMode ? 'HIGH' : 'MEDIUM',
  };
}

export function classifyProviderError(err: unknown): {
  status: number;
  kind: 'auth' | 'quota' | 'transient' | 'not_found' | 'bad_request' | 'parse' | 'other';
  detail: string;
} {
  const status =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : typeof err === 'object' && err !== null && 'statusCode' in err
        ? Number((err as { statusCode?: unknown }).statusCode)
        : err instanceof AiProviderError
          ? err.statusCode
          : 0;

  const rawMsg = redactSecrets(err instanceof Error ? err.message : String(err));
  const msg = rawMsg.toLowerCase();
  const detail = rawMsg.replace(/\s+/g, ' ').slice(0, 220);

  if (
    status === 401 ||
    status === 403 ||
    msg.includes('api_key_invalid') ||
    msg.includes('api key not valid') ||
    msg.includes('permission_denied') ||
    msg.includes('unauthorized')
  ) {
    return { status: status === 403 ? 403 : 401, kind: 'auth', detail };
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

  if (status === 400 || msg.includes('invalid_argument') || msg.includes('bad request')) {
    return { status: 400, kind: 'bad_request', detail };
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
  const parsed = tryParseRawExtractionJson(rawText);
  if (parsed) return parsed;

  throw new AiProviderError(
    'AI থেকে প্রাপ্ত তথ্য সঠিকভাবে পড়া যায়নি (JSON ত্রুটি)।',
    502,
    'PARSE_ERROR',
    rawText.trim().slice(0, 220)
  );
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
  const isLegacyGemini25 = model.startsWith('gemini-2.5');
  const tryPerPartUltraHigh = !isLegacyGemini25 && !ultraHighUnsupportedModels.has(model);

  const invoke = (useUltraHighPart: boolean) => {
    const imagePart: Record<string, unknown> = {
      inlineData: { data: base64Image, mimeType },
      ...(useUltraHighPart
        ? { mediaResolution: { level: 'MEDIA_RESOLUTION_ULTRA_HIGH' } }
        : {}),
    };
    const generationConfig: Record<string, unknown> = {
      ...(isLegacyGemini25 ? { temperature: 0 } : {}),
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      responseMimeType: 'application/json',
      responseSchema: buildVisionSchema(includeParentEnglish),
      ...(useUltraHighPart ? {} : { mediaResolution: 'MEDIA_RESOLUTION_HIGH' }),
      thinkingConfig: buildThinkingConfig(model, deepMode),
    };

    return callGeminiNativeRest({
      apiKey,
      model,
      timeoutMs,
      contents: [
        {
          role: 'user',
          parts: [imagePart, { text: buildGroundedPrompt(includeParentEnglish) }],
        },
      ],
      generationConfig,
    });
  };

  let res = await invoke(tryPerPartUltraHigh);
  if (
    !res.ok &&
    tryPerPartUltraHigh &&
    res.status === 400 &&
    /media|ultra_high|level|unknown name|invalid_argument/i.test(res.errorMessage || '')
  ) {
    ultraHighUnsupportedModels.add(model);
    res = await invoke(false);
  }

  if (!res.ok) {
    const err = new Error(res.errorMessage || `Gemini HTTP ${res.status}`) as Error & {
      status: number;
    };
    err.status = res.status || 502;
    throw err;
  }

  if (!res.text.trim()) {
    throw new AiProviderError(
      'ডকুমেন্ট থেকে কোনো টেক্সট পাওয়া যায়নি।',
      422,
      'UNREADABLE',
      `${model}: empty text`
    );
  }

  return parseGeminiJsonSafe(res.text);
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
        max_tokens: MAX_OUTPUT_TOKENS,
        messages: [
          { role: 'system', content: promptText },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: includeParentEnglish
                  ? 'Extract JSON with detectedScript, rawIdDigitsOriginalScript, rawDobOriginalScript, dobInWords, boxedDigitsSpaced, documentType, unionName, banglaName, englishName, isEnglishNameGenerated, isBanglaNameGenerated, fatherNameBangla, isFatherBanglaGenerated, motherNameBangla, isMotherBanglaGenerated, dob, idNumber, fatherNameEnglish, isFatherEnglishGenerated, motherNameEnglish, isMotherEnglishGenerated.'
                  : 'Extract JSON with detectedScript, rawIdDigitsOriginalScript, rawDobOriginalScript, dobInWords, boxedDigitsSpaced, documentType, unionName, banglaName, englishName, isEnglishNameGenerated, isBanglaNameGenerated, fatherNameBangla, isFatherBanglaGenerated, motherNameBangla, isMotherBanglaGenerated, dob, idNumber.',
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
    rawIdDigitsOriginalScript: idMatch,
    rawDobOriginalScript: dobMatch,
    dobInWords: '',
    documentType: idMatch.length === 17 && !/^\d{3}\s/.test(text) ? 'BIRTH_CERT_DIGITAL' : 'NID',
    unionName: /বেগমপুর|begampur/i.test(text) ? 'Begampur Union Parishad' : '',
    banglaName: '',
    englishName: nameMatch,
    isEnglishNameGenerated: false,
    isBanglaNameGenerated: false,
    fatherNameBangla: '',
    isFatherBanglaGenerated: false,
    fatherNameEnglish: '',
    isFatherEnglishGenerated: false,
    motherNameBangla: '',
    isMotherBanglaGenerated: false,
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
        max_tokens: MAX_OUTPUT_TOKENS,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: buildGroundedPrompt(includeParentEnglish) },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: 'Extract JSON matching schema including boxedDigitsSpaced and dobInWords.',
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

function isCoreEmpty(normalized: ExtractedPersonData): boolean {
  return (
    !normalized.banglaName &&
    !normalized.englishName &&
    !normalized.idNumber &&
    !normalized.dob
  );
}

function addUnique(list: string[], value: string) {
  if (value && !list.includes(value)) {
    list.push(value);
  }
}

const VALID_ID_BY_TYPE: Record<ExtractedPersonData['documentType'], readonly number[]> = {
  NID: [10, 13, 17],
  BIRTH_CERT_DIGITAL: [17, 13],
  BIRTH_CERT_OLD: [17, 13],
  UNKNOWN: [17, 13, 10],
};

function needsSarvamAccuracyEscalation(data: ExtractedPersonData): boolean {
  const hasBanglaName = /[\u0980-\u09FF]/.test(data.banglaName);
  const oldBrcIssue =
    data.documentType === 'BIRTH_CERT_OLD' &&
    (data.warnings.length > 0 ||
      (data.boxedDigitsSpaced ?? '').includes('?') ||
      !hasBanglaName ||
      data.idNumber.length !== 17);
  return oldBrcIssue || !hasBanglaName;
}

function scoreExtractionConfidence(data: ExtractedPersonData): number {
  let score = 0;
  const validLens = VALID_ID_BY_TYPE[data.documentType] ?? VALID_ID_BY_TYPE.UNKNOWN;
  if (validLens.includes(data.idNumber.length)) score += 30;
  if (data.brcSegments?.yearOk === true) score += 20;
  if (data.brcSegments?.isBegampurCode) score += 10;
  if (/[\u0980-\u09FF]/.test(data.banglaName)) score += 15;
  if (/[\u0980-\u09FF]/.test(data.fatherNameBangla)) score += 10;
  if (/[\u0980-\u09FF]/.test(data.motherNameBangla)) score += 10;
  if (data.englishName) score += 5;
  score -= data.warnings.length * 12;
  return score;
}

async function refineBidirectionalNamesWithSarvam(
  raw: RawExtractionResult,
  options: {
    includeParentEnglish: boolean;
    remainingMs: number;
  }
): Promise<RawExtractionResult> {
  if (!hasSarvamApiKey() || options.remainingMs < 3_500) {
    return raw;
  }

  const jobs: Array<{
    field:
    | 'englishName'
    | 'fatherNameEnglish'
    | 'motherNameEnglish'
    | 'banglaName'
    | 'fatherNameBangla'
    | 'motherNameBangla';
    flagField:
    | 'isEnglishNameGenerated'
    | 'isFatherEnglishGenerated'
    | 'isMotherEnglishGenerated'
    | 'isBanglaNameGenerated'
    | 'isFatherBanglaGenerated'
    | 'isMotherBanglaGenerated';
    source: string;
    direction: 'bn-to-en' | 'en-to-bn';
  }> = [];

  if (!raw.englishName && raw.banglaName) {
    jobs.push({
      field: 'englishName',
      flagField: 'isEnglishNameGenerated',
      source: raw.banglaName,
      direction: 'bn-to-en',
    });
  }
  if (options.includeParentEnglish) {
    if (!raw.fatherNameEnglish && raw.fatherNameBangla) {
      jobs.push({
        field: 'fatherNameEnglish',
        flagField: 'isFatherEnglishGenerated',
        source: raw.fatherNameBangla,
        direction: 'bn-to-en',
      });
    }
    if (!raw.motherNameEnglish && raw.motherNameBangla) {
      jobs.push({
        field: 'motherNameEnglish',
        flagField: 'isMotherEnglishGenerated',
        source: raw.motherNameBangla,
        direction: 'bn-to-en',
      });
    }
  }
  if (!raw.banglaName && raw.englishName) {
    jobs.push({
      field: 'banglaName',
      flagField: 'isBanglaNameGenerated',
      source: raw.englishName,
      direction: 'en-to-bn',
    });
  }
  if (!raw.fatherNameBangla && raw.fatherNameEnglish) {
    jobs.push({
      field: 'fatherNameBangla',
      flagField: 'isFatherBanglaGenerated',
      source: raw.fatherNameEnglish,
      direction: 'en-to-bn',
    });
  }
  if (!raw.motherNameBangla && raw.motherNameEnglish) {
    jobs.push({
      field: 'motherNameBangla',
      flagField: 'isMotherBanglaGenerated',
      source: raw.motherNameEnglish,
      direction: 'en-to-bn',
    });
  }

  if (jobs.length === 0) return raw;

  const updated = { ...raw };
  const capMs = Math.min(3_500, options.remainingMs - 500);
  if (capMs < 800) return raw;

  await Promise.all(
    jobs.map(async (job) => {
      try {
        const translated = await transliterateWithSarvam(job.source, job.direction, {
          timeoutMs: capMs,
        });
        if (translated) {
          (updated[job.field] as string) =
            job.direction === 'bn-to-en' ? translated.toUpperCase() : translated;
          (updated[job.flagField] as boolean) = true;
        }
      } catch {
        // Non-blocking: local normalizeExtractedData transliteration handles fallback
      }
    })
  );

  return updated;
}

export async function extractBdDocumentWithAi(
  base64Image: string,
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp',
  options: {
    padZero?: boolean;
    deepScan?: boolean;
    includeParentEnglish?: boolean;
    provider?: ScanProviderPreference;
  } = {}
): Promise<ScanExtractionResult> {
  const t0 = Date.now();
  const padZero = options.padZero ?? true;
  const deepMode = options.deepScan ?? false;
  const includeParentEnglish = options.includeParentEnglish ?? false;
  const provider: ScanProviderPreference = options.provider ?? 'auto';

  const remainingBudget = () => CASCADE_DEADLINE_MS - (Date.now() - t0);

  const providersTried: string[] = [];
  const keysTried: string[] = [];
  const errors: ProviderAttemptError[] = [];
  const failureNotes: string[] = [];

  const buildDebugInfo = (httpStatus?: number): ScanDebugInfo => ({
    providersTried: [...providersTried],
    keysTried: [...keysTried],
    ...(httpStatus !== undefined
      ? { httpStatus }
      : errors.length > 0 && errors[errors.length - 1].httpStatus
        ? { httpStatus: errors[errors.length - 1].httpStatus }
        : {}),
    errors: errors.map((e) => ({ ...e, detail: redactSecrets(e.detail) })),
  });

  // Direct Sarvam-only routing (skip Google Cloud Vision & Gemini completely)
  if (provider === 'sarvam') {
    addUnique(providersTried, 'sarvam');
    if (!hasSarvamApiKey()) {
      const errDetail = 'SARVAM_API_KEY is missing in server environment.';
      errors.push({
        provider: 'sarvam',
        httpStatus: 500,
        detail: errDetail,
      });
      throw new AiProviderError(
        'সার্ভারে SARVAM_API_KEY কনফিগার করা নেই।',
        500,
        'MISSING_KEY',
        errDetail,
        buildDebugInfo(500)
      );
    }

    const attemptStart = Date.now();
    try {
      const sarvamRes = await extractWithSarvamVision(base64Image, mimeType, {
        includeParentEnglish,
        timeoutMs: CASCADE_DEADLINE_MS,
        ...(deepMode ? { mode: 'accurate' as const, preferDocAi: true } : {}),
      });

      const raw =
        sarvamRes.extracted ??
        (sarvamRes.rawText.trim()
          ? await structureOcrTextWithSarvam(sarvamRes.rawText, {
            includeParentEnglish,
            timeoutMs: Math.max(remainingBudget(), 2_500),
          })
          : null);

      if (!raw) {
        throw new AiProviderError(
          'ডকুমেন্ট থেকে কোনো টেক্সট পাওয়া যায়নি।',
          422,
          'UNREADABLE',
          'Sarvam returned empty extraction',
          buildDebugInfo(422)
        );
      }

      const normalized = normalizeExtractedData(raw, {
        padZero,
        includeParentEnglish,
      });

      if (isCoreEmpty(normalized)) {
        throw new AiProviderError(
          'ছবি থেকে নাম, জন্ম তারিখ বা আইডি নম্বর পড়া যায়নি। অনুগ্রহ করে ছবিটি ক্রপ করে আবার চেষ্টা করুন অথবা গভীর স্ক্যান ব্যবহার করুন।',
          422,
          'UNREADABLE',
          `sarvam/${sarvamRes.modelUsed} returned empty core fields`,
          buildDebugInfo(422)
        );
      }

      return {
        data: normalized,
        meta: {
          elapsedMs: Date.now() - t0,
          providerUsed: 'sarvam',
          modelUsed: sarvamRes.modelUsed,
          keyIndexUsed: 0,
          deepScan: deepMode,
          includeParentEnglish,
          fallbackUsed: false,
          debugInfo: buildDebugInfo(),
        },
      };
    } catch (err) {
      if (err instanceof AiProviderError) {
        throw new AiProviderError(
          err.message,
          err.statusCode,
          err.code,
          err.debug,
          err.debugInfo ?? buildDebugInfo(err.statusCode)
        );
      }
      const info = classifyProviderError(err);
      errors.push({
        provider: 'sarvam',
        httpStatus: info.status,
        detail: info.detail,
        latencyMs: Date.now() - attemptStart,
      });
      const debugSummary = `sarvam:${info.status}(${info.detail.slice(0, 120)})`;
      const dbg = buildDebugInfo(info.status);

      if (info.kind === 'auth') {
        throw new AiProviderError(
          'Sarvam API কী সঠিক নয় বা অনুমোদিত নয়। অনুগ্রহ করে সার্ভারের SARVAM_API_KEY যাচাই করুন।',
          401,
          'INVALID_KEY',
          debugSummary,
          dbg
        );
      }
      if (info.kind === 'quota') {
        throw new AiProviderError(
          'Sarvam API কোটা আপাতত শেষ হয়েছে। কয়েক সেকেন্ড পর আবার চেষ্টা করুন অথবা Gemini ব্যবহার করুন।',
          429,
          'QUOTA_EXCEEDED',
          debugSummary,
          dbg
        );
      }
      throw new AiProviderError(
        'Sarvam AI সার্ভার থেকে দ্রুত উত্তর পাওয়া যায়নি। ছবিটি আরও পরিষ্কারভাবে ক্রপ করে আবার চেষ্টা করুন বা Gemini চালান।',
        info.status === 408 ? 408 : 502,
        'UPSTREAM_BUSY',
        debugSummary,
        dbg
      );
    }
  }

  // Optional Google Cloud Vision booster (for 'auto' or 'gemini')
  if (process.env.GOOGLE_CLOUD_VISION_API_KEY?.trim()) {
    addUnique(providersTried, 'cloud-vision');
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
            providerUsed: 'cloud-vision',
            modelUsed: 'google-cloud-vision',
            keyIndexUsed: 0,
            deepScan: deepMode,
            includeParentEnglish,
            fallbackUsed: false,
            debugInfo: buildDebugInfo(),
          },
        };
      }
    } catch (err) {
      const detail = redactSecrets(
        err instanceof Error ? err.message : String(err)
      ).slice(0, 140);
      failureNotes.push(`cloud-vision:${detail}`);
      errors.push({
        provider: 'cloud-vision',
        httpStatus: 502,
        detail,
      });
    }
  }

  const keys = collectGeminiApiKeys();
  const sarvamAvailable = provider === 'auto' && hasSarvamApiKey();

  if (keys.length === 0 && !sarvamAvailable) {
    const errDetail = 'No GEMINI_API_KEY or GEMINI_API_KEYS set in server environment.';
    errors.push({
      provider: 'gemini',
      httpStatus: 500,
      detail: errDetail,
    });
    throw new AiProviderError(
      'সার্ভারে GEMINI_API_KEY বা GEMINI_API_KEYS কনফিগার করা নেই।',
      500,
      'MISSING_KEY',
      errDetail,
      buildDebugInfo(500)
    );
  }

  const models = deepMode ? DEEP_MODEL_CASCADE : FAST_MODEL_CASCADE;
  let sawQuota = false;
  let sawAuthOnly = keys.length > 0;
  let transientAttempts = 0;

  if (keys.length > 0) {
    addUnique(providersTried, 'gemini');
    const geminiReserveMs = sarvamAvailable ? FAILOVER_RESERVE_MS : MIN_REMAINING_BUDGET_MS;

    // Model-outer, key-inner rotation: a 429 on key#1 immediately tries key#2 on the top model
    for (const model of models) {
      if (transientAttempts >= MAX_TRANSIENT_ATTEMPTS) break;

      for (let keyIndex = 0; keyIndex < keys.length; keyIndex += 1) {
        if (transientAttempts >= MAX_TRANSIENT_ATTEMPTS) break;

        const keyTag = `key:${keyIndex}`;
        const keyLabel = `key#${keyIndex + 1}`;
        if (isCoolingDown(keyTag)) continue;

        const pairTag = `${keyTag}:${model}`;
        if (isCoolingDown(pairTag)) continue;

        const remainingMs = remainingBudget();
        if (remainingMs < geminiReserveMs) {
          failureNotes.push(`deadline(${remainingMs}ms)`);
          break;
        }

        addUnique(keysTried, keyLabel);
        const apiKey = keys[keyIndex];
        const maxAttemptMs = sarvamAvailable
          ? deepMode
            ? 10_000
            : 7_500
          : deepMode
            ? 20_000
            : 14_000;
        const availableForAttempt = sarvamAvailable
          ? remainingMs - FAILOVER_RESERVE_MS
          : remainingMs;
        const attemptTimeoutMs = Math.max(1_000, Math.min(maxAttemptMs, availableForAttempt));
        const attemptStart = Date.now();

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
          const refinedRaw = await refineBidirectionalNamesWithSarvam(raw, {
            includeParentEnglish,
            remainingMs: remainingBudget(),
          });
          const normalized = normalizeExtractedData(refinedRaw, {
            padZero,
            includeParentEnglish,
          });

          if (isCoreEmpty(normalized)) {
            throw new AiProviderError(
              'ছবি থেকে নাম, জন্ম তারিখ বা আইডি নম্বর পড়া যায়নি। অনুগ্রহ করে ছবিটি ক্রপ করে আবার চেষ্টা করুন অথবা গভীর স্ক্যান ব্যবহার করুন।',
              422,
              'UNREADABLE',
              `model=${model} ${keyLabel} returned empty core fields`,
              buildDebugInfo(422)
            );
          }

          let finalData = normalized;
          let finalProvider: 'gemini' | 'sarvam' = 'gemini';
          let finalModel: string = model;
          let finalKeyIndex = keyIndex + 1;
          let finalFallback = keyIndex > 0 || model !== models[0];

          // Automatic accuracy escalation to Sarvam docAi (bn-IN) when Old BRC/Bangla quality triggers fire
          if (
            sarvamAvailable &&
            needsSarvamAccuracyEscalation(normalized) &&
            remainingBudget() >= 7_000
          ) {
            addUnique(providersTried, 'sarvam');
            const escalStart = Date.now();
            try {
              const escalRes = await extractWithSarvamVision(base64Image, mimeType, {
                includeParentEnglish,
                timeoutMs: remainingBudget(),
                mode: 'accurate',
                preferDocAi: true,
              });
              const escalRaw =
                escalRes.extracted ??
                (escalRes.rawText.trim()
                  ? await structureOcrTextWithSarvam(escalRes.rawText, {
                    includeParentEnglish,
                    timeoutMs: Math.max(remainingBudget(), 2_000),
                  })
                  : null);
              if (escalRaw) {
                const escalNormalized = normalizeExtractedData(escalRaw, {
                  padZero,
                  includeParentEnglish,
                });
                if (
                  !isCoreEmpty(escalNormalized) &&
                  scoreExtractionConfidence(escalNormalized) > scoreExtractionConfidence(normalized)
                ) {
                  finalData = escalNormalized;
                  finalProvider = 'sarvam';
                  finalModel = escalRes.modelUsed;
                  finalKeyIndex = 0;
                  finalFallback = true;
                }
              }
            } catch (escalErr) {
              const escalInfo = classifyProviderError(escalErr);
              errors.push({
                provider: 'sarvam',
                httpStatus: escalInfo.status,
                detail: `escalation: ${escalInfo.detail}`,
                latencyMs: Date.now() - escalStart,
              });
            }
          }

          return {
            data: finalData,
            meta: {
              elapsedMs: Date.now() - t0,
              providerUsed: finalProvider,
              modelUsed: finalModel,
              keyIndexUsed: finalKeyIndex,
              deepScan: deepMode,
              includeParentEnglish,
              fallbackUsed: finalFallback,
              debugInfo: buildDebugInfo(),
            },
          };
        } catch (err) {
          if (err instanceof AiProviderError && err.code === 'UNREADABLE') {
            throw err;
          }
          const info = classifyProviderError(err);
          const latencyMs = Date.now() - attemptStart;
          failureNotes.push(`k${keyIndex + 1}/${model}:${info.status}(${info.detail.slice(0, 90)})`);
          errors.push({
            provider: 'gemini',
            model,
            keyLabel,
            httpStatus: info.status,
            detail: info.detail,
            latencyMs,
          });

          if (info.kind === 'auth') {
            markCooldown(keyTag, AUTH_COOLDOWN_MS);
            continue; // Does NOT consume transientAttempts
          }

          sawAuthOnly = false;

          if (info.kind === 'not_found' || info.kind === 'bad_request') {
            markCooldown(pairTag, NOT_FOUND_COOLDOWN_MS);
            continue; // Does NOT consume transientAttempts
          }

          if (info.kind === 'quota') {
            sawQuota = true;
            markCooldown(pairTag, QUOTA_COOLDOWN_MS);
            continue; // Does NOT consume transientAttempts so all keys are always rotated
          }

          transientAttempts += 1;
        }
      }

      if (remainingBudget() < geminiReserveMs) {
        break;
      }
    }
  }

  // Automatic failover to Sarvam AI when provider === 'auto' and Sarvam key is configured
  if (sarvamAvailable) {
    addUnique(providersTried, 'sarvam');
    const sarvamTimeoutMs = Math.max(remainingBudget(), FAILOVER_RESERVE_MS);
    const attemptStart = Date.now();
    try {
      const sarvamRes = await extractWithSarvamVision(base64Image, mimeType, {
        includeParentEnglish,
        timeoutMs: sarvamTimeoutMs,
        ...(deepMode ? { mode: 'accurate' as const, preferDocAi: true } : {}),
      });
      const raw =
        sarvamRes.extracted ??
        (sarvamRes.rawText.trim()
          ? await structureOcrTextWithSarvam(sarvamRes.rawText, {
            includeParentEnglish,
            timeoutMs: Math.max(remainingBudget(), 2_500),
          })
          : null);

      if (raw) {
        const normalized = normalizeExtractedData(raw, {
          padZero,
          includeParentEnglish,
        });
        if (!isCoreEmpty(normalized)) {
          return {
            data: normalized,
            meta: {
              elapsedMs: Date.now() - t0,
              providerUsed: 'sarvam',
              modelUsed: sarvamRes.modelUsed,
              keyIndexUsed: 0,
              deepScan: deepMode,
              includeParentEnglish,
              fallbackUsed: true,
              debugInfo: buildDebugInfo(),
            },
          };
        }
        sawAuthOnly = false;
        errors.push({
          provider: 'sarvam',
          model: sarvamRes.modelUsed,
          httpStatus: 422,
          detail: 'Sarvam returned empty core fields',
          latencyMs: Date.now() - attemptStart,
        });
      } else {
        sawAuthOnly = false;
      }
    } catch (err) {
      const info = classifyProviderError(err);
      failureNotes.push(`sarvam:${info.status}(${info.detail.slice(0, 90)})`);
      errors.push({
        provider: 'sarvam',
        httpStatus: info.status,
        detail: info.detail,
        latencyMs: Date.now() - attemptStart,
      });
      if (info.kind !== 'auth') {
        sawAuthOnly = false;
      }
      if (info.kind === 'quota') {
        sawQuota = true;
      }
    }
  }

  // Secondary backups only for provider === 'auto' while deadline budget >= 2500ms
  if (provider === 'auto' && remainingBudget() >= MIN_REMAINING_BUDGET_MS) {
    if (process.env.OPENROUTER_API_KEY?.trim()) {
      addUnique(providersTried, 'openrouter');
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
              providerUsed: 'openrouter',
              modelUsed: process.env.OPENROUTER_MODEL?.trim() || 'openrouter-free',
              keyIndexUsed: 0,
              deepScan: deepMode,
              includeParentEnglish,
              fallbackUsed: true,
              debugInfo: buildDebugInfo(),
            },
          };
        }
      } catch (err) {
        const detail = redactSecrets(
          err instanceof Error ? err.message : String(err)
        ).slice(0, 120);
        failureNotes.push(`openrouter:${detail}`);
        errors.push({ provider: 'openrouter', httpStatus: 502, detail });
      }
    }
  }

  if (provider === 'auto' && remainingBudget() >= MIN_REMAINING_BUDGET_MS) {
    if (process.env.OCR_SPACE_API_KEY?.trim()) {
      addUnique(providersTried, 'ocr-space');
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
              providerUsed: 'ocr-space',
              modelUsed: 'ocr-space-backup',
              keyIndexUsed: 0,
              deepScan: false,
              includeParentEnglish,
              fallbackUsed: true,
              debugInfo: buildDebugInfo(),
            },
          };
        }
      } catch (err) {
        const detail = redactSecrets(
          err instanceof Error ? err.message : String(err)
        ).slice(0, 120);
        failureNotes.push(`ocr-space:${detail}`);
        errors.push({ provider: 'ocr-space', httpStatus: 502, detail });
      }
    }
  }

  if (provider === 'auto' && remainingBudget() >= MIN_REMAINING_BUDGET_MS) {
    if (process.env.FALLBACK_API_BASE_URL?.trim() && process.env.FALLBACK_API_KEY?.trim()) {
      addUnique(providersTried, 'fallback');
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
              providerUsed: 'fallback',
              modelUsed: process.env.FALLBACK_MODEL?.trim() || 'fallback',
              keyIndexUsed: 0,
              deepScan: false,
              includeParentEnglish,
              fallbackUsed: true,
              debugInfo: buildDebugInfo(),
            },
          };
        }
      } catch (err) {
        const detail = redactSecrets(
          err instanceof Error ? err.message : String(err)
        ).slice(0, 120);
        failureNotes.push(`oai-fallback:${detail}`);
        errors.push({ provider: 'fallback', httpStatus: 502, detail });
      }
    }
  }

  const debugSummary =
    failureNotes.join(' | ').slice(0, 450) || 'All configured keys/models are cooling down.';

  if (sawAuthOnly && errors.length > 0) {
    throw new AiProviderError(
      'Gemini API কী সঠিক নয় বা অনুমোদিত নয়। অনুগ্রহ করে সার্ভারের API কী যাচাই করে আবার চেষ্টা করুন।',
      401,
      'INVALID_KEY',
      debugSummary,
      buildDebugInfo(401)
    );
  }

  if (sawQuota) {
    throw new AiProviderError(
      'ফ্রি API কোটা আপাতত শেষ হয়েছে। কয়েক সেকেন্ড পর আবার চেষ্টা করুন অথবা গভীর স্ক্যান ব্যবহার করুন।',
      429,
      'QUOTA_EXCEEDED',
      debugSummary,
      buildDebugInfo(429)
    );
  }

  const finalStatus =
    errors.length > 0 && errors.every((e) => e.httpStatus === 408) ? 408 : 502;

  throw new AiProviderError(
    'AI সার্ভার থেকে দ্রুত উত্তর পাওয়া যায়নি। ছবিটি আরও পরিষ্কারভাবে ক্রপ করে আবার চেষ্টা করুন বা গভীর স্ক্যান চালান।',
    finalStatus,
    'UPSTREAM_BUSY',
    debugSummary,
    buildDebugInfo(finalStatus)
  );
}
