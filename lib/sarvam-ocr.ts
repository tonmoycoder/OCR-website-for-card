import { SarvamAIClient, type SarvamAI } from 'sarvamai';
import { redactSecrets } from './api-keys';
import {
  buildGroundedPrompt,
  tryParseRawExtractionJson,
  type RawExtractionResult,
} from './gemini-schema';

export interface SarvamOcrResult {
  rawText: string;
  extracted?: RawExtractionResult;
  modelUsed: string;
  latencyMs: number;
  mode: 'document-intelligence' | 'vision-chat' | 'hybrid';
}

export class SarvamOcrError extends Error {
  public readonly status: number;

  constructor(message: string, status = 502) {
    super(message);
    this.name = 'SarvamOcrError';
    this.status = status;
  }
}

export function hasSarvamApiKey(): boolean {
  return Boolean((process.env.SARVAM_API_KEY ?? '').trim());
}

function getSarvamApiKey(): string {
  const key = (process.env.SARVAM_API_KEY ?? '').trim();
  if (!key) {
    throw new SarvamOcrError('SARVAM_API_KEY is not configured.', 500);
  }
  return key;
}

function sanitizeSarvamText(input: unknown, keyToRedact?: string): string {
  return redactSecrets(String(input ?? ''), keyToRedact)
    .replace(/\s+/g, ' ')
    .trim();
}

function extractStatusCode(err: unknown): number {
  if (typeof err === 'object' && err !== null) {
    if ('statusCode' in err && typeof (err as { statusCode?: unknown }).statusCode === 'number') {
      return (err as { statusCode: number }).statusCode;
    }
    if ('status' in err && typeof (err as { status?: unknown }).status === 'number') {
      return (err as { status: number }).status;
    }
  }
  return 502;
}

function toSarvamError(err: unknown, keyToRedact?: string): SarvamOcrError {
  if (err instanceof SarvamOcrError) return err;
  const status = extractStatusCode(err);
  const rawMsg = err instanceof Error ? err.message : String(err);
  const cleanMsg = sanitizeSarvamText(rawMsg, keyToRedact).slice(0, 260);
  if (
    err instanceof Error &&
    (err.name === 'AbortError' || /timeout|aborted/i.test(rawMsg))
  ) {
    return new SarvamOcrError(cleanMsg || 'Sarvam request timed out', 408);
  }
  return new SarvamOcrError(cleanMsg || `Sarvam error (${status})`, status);
}

function buildSarvamJsonInstruction(includeParentEnglish: boolean): string {
  const parentFields = includeParentEnglish
    ? ', "fatherNameEnglish": string, "isFatherEnglishGenerated": boolean, "motherNameEnglish": string, "isMotherEnglishGenerated": boolean'
    : '';
  return `${buildGroundedPrompt(includeParentEnglish)}

OUTPUT FORMAT REQUIREMENT:
Return ONLY a single valid JSON object (no markdown fences, no commentary) with exact keys in order:
{"detectedScript": "BANGLA_ONLY"|"ENGLISH_ONLY"|"BILINGUAL", "rawIdDigitsOriginalScript": string, "rawDobOriginalScript": string, "dobInWords": string, "boxedDigitsSpaced": string, "documentType": "NID"|"BIRTH_CERT_DIGITAL"|"BIRTH_CERT_OLD"|"UNKNOWN", "unionName": string, "banglaName": string, "englishName": string, "isEnglishNameGenerated": boolean, "isBanglaNameGenerated": boolean, "fatherNameBangla": string, "isFatherBanglaGenerated": boolean, "motherNameBangla": string, "isMotherBanglaGenerated": boolean, "dob": string, "idNumber": string${parentFields}}`;
}

function hasAnyCoreField(raw: RawExtractionResult): boolean {
  return Boolean(
    raw.banglaName ||
      raw.englishName ||
      raw.idNumber ||
      raw.dob ||
      raw.rawIdDigitsOriginalScript ||
      raw.boxedDigitsSpaced
  );
}

function createAbortHelper(timeoutMs: number) {
  const controller = new AbortController();
  const clamped = Math.max(500, timeoutMs);
  const timer = setTimeout(() => {
    controller.abort(new Error(`SARVAM_TIMEOUT_${clamped}MS`));
  }, clamped);
  return {
    signal: controller.signal,
    cleanup: () => clearTimeout(timer),
    timeoutInSeconds: Math.max(1, Math.ceil(clamped / 1000)),
  };
}

/**
 * Structures raw OCR text into the BD DocScan JSON schema using Sarvam `sarvam-105b`
 * (`sarvam-m` is deprecated on `/v1/chat/completions`).
 */
export async function structureOcrTextWithSarvam(
  rawOcrText: string,
  options?: {
    includeParentEnglish?: boolean;
    timeoutMs?: number;
  }
): Promise<RawExtractionResult> {
  const apiKey = getSarvamApiKey();
  const includeParentEnglish = options?.includeParentEnglish ?? false;
  const timeoutMs = options?.timeoutMs ?? 8_000;
  const client = new SarvamAIClient({ apiSubscriptionKey: apiKey });
  const abort = createAbortHelper(timeoutMs);

  try {
    const response = await client.chat.completions(
      {
        model: 'sarvam-105b',
        temperature: 0,
        max_tokens: 2048,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: buildSarvamJsonInstruction(includeParentEnglish),
          },
          {
            role: 'user',
            content: `RAW DOCUMENT OCR TEXT:\n${rawOcrText}\n\nExtract the structured JSON now.`,
          },
        ],
      },
      {
        abortSignal: abort.signal,
        timeoutInSeconds: abort.timeoutInSeconds,
        maxRetries: 0,
      }
    );

    const content = response.choices?.[0]?.message?.content ?? '';
    const parsed = tryParseRawExtractionJson(content);
    if (!parsed) {
      throw new SarvamOcrError('Sarvam sarvam-105b returned unparseable JSON.', 502);
    }
    return parsed;
  } catch (err) {
    throw toSarvamError(err, apiKey);
  } finally {
    abort.cleanup();
  }
}

async function runSarvamVisionChat(
  client: SarvamAIClient,
  apiKey: string,
  cleanBase64: string,
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp',
  includeParentEnglish: boolean,
  timeoutMs: number
): Promise<SarvamOcrResult> {
  const t0 = Date.now();
  const models: Array<'glm5.3-flash' | 'gemma4'> = ['glm5.3-flash', 'gemma4'];
  let lastError: SarvamOcrError | null = null;

  for (const model of models) {
    const elapsed = Date.now() - t0;
    const remaining = timeoutMs - elapsed;
    if (remaining < 1_000) break;

    const abort = createAbortHelper(remaining);
    try {
      const response = await client.chat.completionsV2(
        {
          model,
          temperature: 0,
          max_tokens: 4096,
          ...(model === 'glm5.3-flash' ? { reasoning_effort: 'low' as const } : {}),
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'user',
              content: [
                {
                  type: 'text',
                  text: buildSarvamJsonInstruction(includeParentEnglish),
                },
                {
                  type: 'image_url',
                  image_url: {
                    url: `data:${mimeType};base64,${cleanBase64}`,
                  },
                },
              ],
            },
          ],
        },
        {
          abortSignal: abort.signal,
          timeoutInSeconds: abort.timeoutInSeconds,
          maxRetries: 0,
        }
      );

      const content = response.choices?.[0]?.message?.content ?? '';
      const parsed = content ? tryParseRawExtractionJson(content) : null;
      if (parsed && hasAnyCoreField(parsed)) {
        return {
          rawText: content,
          extracted: parsed,
          modelUsed: model,
          latencyMs: Date.now() - t0,
          mode: 'vision-chat',
        };
      }
      lastError = new SarvamOcrError(
        `Sarvam ${model} returned empty or unparseable extraction`,
        502
      );
    } catch (err) {
      lastError = toSarvamError(err, apiKey);
      if (lastError.status === 401 || lastError.status === 403) {
        throw lastError;
      }
    } finally {
      abort.cleanup();
    }
  }

  throw lastError ?? new SarvamOcrError('Sarvam V2 Vision failed.', 502);
}

async function runSarvamDocAi(
  client: SarvamAIClient,
  apiKey: string,
  cleanBase64: string,
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp',
  language: string,
  includeParentEnglish: boolean,
  timeoutMs: number
): Promise<SarvamOcrResult> {
  const t0 = Date.now();
  const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
  const fileBuf = Buffer.from(cleanBase64, 'base64');
  const abort = createAbortHelper(timeoutMs);

  try {
    const startRes = await client.docAi.parse(
      {
        file: [{ data: fileBuf, filename: `document.${ext}`, contentType: mimeType }],
        language,
        output_format: 'json',
      },
      {
        abortSignal: abort.signal,
        timeoutInSeconds: abort.timeoutInSeconds,
        maxRetries: 0,
      }
    );

    let status = startRes.status;
    const terminalStatuses = new Set(['completed', 'partially_completed', 'failed', 'rejected']);
    const pollIntervalMs = 700;

    while (!terminalStatuses.has(status)) {
      const remaining = timeoutMs - (Date.now() - t0);
      if (remaining < 1_200) {
        throw new SarvamOcrError('Sarvam Document Intelligence polling timed out.', 408);
      }
      await new Promise((resolve) => setTimeout(resolve, Math.min(pollIntervalMs, remaining)));
      const statusRes = await client.docAi.getStatus(startRes.job_id, {
        abortSignal: abort.signal,
        timeoutInSeconds: Math.max(1, Math.ceil((timeoutMs - (Date.now() - t0)) / 1000)),
        maxRetries: 0,
      });
      status = statusRes.status;
    }

    if (status === 'failed' || status === 'rejected') {
      throw new SarvamOcrError(`Sarvam docAi job ended with status ${status}`, 502);
    }

    const remainingForResults = timeoutMs - (Date.now() - t0);
    const results = await client.docAi.getResults(
      startRes.job_id,
      { format: 'json' },
      {
        abortSignal: abort.signal,
        timeoutInSeconds: Math.max(1, Math.ceil(Math.max(1000, remainingForResults) / 1000)),
        maxRetries: 0,
      }
    );

    const parseResults = results as SarvamAI.DocAiParseResults;
    const blocks =
      parseResults?.documents?.[0]?.pages?.flatMap((page) => page.blocks ?? []) ?? [];
    const rawText = blocks
      .map((b) => (b.text ?? '').trim())
      .filter(Boolean)
      .join('\n');

    if (!rawText) {
      throw new SarvamOcrError('Sarvam Document Intelligence returned empty text.', 422);
    }

    const remainingForStructuring = timeoutMs - (Date.now() - t0);
    if (remainingForStructuring >= 1_500) {
      const extracted = await structureOcrTextWithSarvam(rawText, {
        includeParentEnglish,
        timeoutMs: remainingForStructuring,
      });
      return {
        rawText,
        extracted,
        modelUsed: 'sarvam-vision-v1+sarvam-105b',
        latencyMs: Date.now() - t0,
        mode: 'hybrid',
      };
    }

    return {
      rawText,
      modelUsed: 'sarvam-vision-v1',
      latencyMs: Date.now() - t0,
      mode: 'document-intelligence',
    };
  } catch (err) {
    throw toSarvamError(err, apiKey);
  } finally {
    abort.cleanup();
  }
}

/**
 * Extracts Bangladeshi NID / Birth Certificate fields using Sarvam AI:
 * - When `preferDocAi` or `mode === 'accurate'`, prioritizes Sarvam Document Intelligence
 *   (`docAi.parse` `bn-IN` -> `sarvam-105b`) and falls back to V2 multimodal Vision.
 * - Otherwise tries fast synchronous V2 Vision (`glm5.3-flash` -> `gemma4`) with `docAi.parse` fallback.
 */
export async function extractWithSarvamVision(
  base64Image: string,
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp',
  options?: {
    includeParentEnglish?: boolean;
    timeoutMs?: number;
    language?: string;
    mode?: 'fast' | 'accurate';
    preferDocAi?: boolean;
  }
): Promise<SarvamOcrResult> {
  const apiKey = getSarvamApiKey();
  const includeParentEnglish = options?.includeParentEnglish ?? false;
  const timeoutMs = options?.timeoutMs ?? 15_000;
  const language = options?.language ?? 'bn-IN';
  const preferDocAi = Boolean(options?.preferDocAi || options?.mode === 'accurate');
  const cleanBase64 = base64Image.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');

  const client = new SarvamAIClient({ apiSubscriptionKey: apiKey });
  const t0 = Date.now();

  if (preferDocAi) {
    try {
      return await runSarvamDocAi(
        client,
        apiKey,
        cleanBase64,
        mimeType,
        language,
        includeParentEnglish,
        timeoutMs
      );
    } catch (docErr) {
      const cleanErr = toSarvamError(docErr, apiKey);
      if (cleanErr.status === 401 || cleanErr.status === 403) {
        throw cleanErr;
      }

      const remaining = timeoutMs - (Date.now() - t0);
      if (remaining >= 2_000) {
        try {
          return await runSarvamVisionChat(
            client,
            apiKey,
            cleanBase64,
            mimeType,
            includeParentEnglish,
            remaining
          );
        } catch (chatErr) {
          throw toSarvamError(chatErr, apiKey);
        }
      }

      throw cleanErr;
    }
  }

  try {
    return await runSarvamVisionChat(
      client,
      apiKey,
      cleanBase64,
      mimeType,
      includeParentEnglish,
      timeoutMs
    );
  } catch (chatErr) {
    const cleanErr = toSarvamError(chatErr, apiKey);
    if (cleanErr.status === 401 || cleanErr.status === 403) {
      throw cleanErr;
    }

    const remaining = timeoutMs - (Date.now() - t0);
    if (remaining >= 4_000) {
      try {
        return await runSarvamDocAi(
          client,
          apiKey,
          cleanBase64,
          mimeType,
          language,
          includeParentEnglish,
          remaining
        );
      } catch (docErr) {
        throw toSarvamError(docErr, apiKey);
      }
    }

    throw cleanErr;
  }
}

/**
 * Transliterates text between Bangla (`bn-IN`) and English (`en-IN`) using Sarvam AI,
 * falling back to `text.translate` (`mayura:v1`) if `text.transliterate` fails.
 */
export async function transliterateWithSarvam(
  text: string,
  direction: 'bn-to-en' | 'en-to-bn',
  options?: { timeoutMs?: number }
): Promise<string> {
  const trimmed = (text ?? '').trim();
  if (!trimmed) return '';

  const apiKey = getSarvamApiKey();
  const timeoutMs = options?.timeoutMs ?? 6_000;
  const client = new SarvamAIClient({ apiSubscriptionKey: apiKey });
  const sourceLang = direction === 'bn-to-en' ? 'bn-IN' : 'en-IN';
  const targetLang = direction === 'bn-to-en' ? 'en-IN' : 'bn-IN';
  const abort = createAbortHelper(timeoutMs);

  try {
    try {
      const res = await client.text.transliterate(
        {
          input: trimmed,
          source_language_code: sourceLang,
          target_language_code: targetLang,
        },
        {
          abortSignal: abort.signal,
          timeoutInSeconds: abort.timeoutInSeconds,
          maxRetries: 0,
        }
      );
      if (res.transliterated_text?.trim()) {
        return res.transliterated_text.trim();
      }
    } catch {
      // Fallback to mayura:v1 translate with explicit output script
    }

    const translated = await client.text.translate(
      {
        input: trimmed,
        source_language_code: sourceLang,
        target_language_code: targetLang,
        model: 'mayura:v1',
        output_script: direction === 'bn-to-en' ? 'roman' : 'fully-native',
      },
      {
        abortSignal: abort.signal,
        timeoutInSeconds: abort.timeoutInSeconds,
        maxRetries: 0,
      }
    );
    return (translated.translated_text ?? '').trim();
  } catch (err) {
    throw toSarvamError(err, apiKey);
  } finally {
    abort.cleanup();
  }
}
