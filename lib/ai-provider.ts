import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { BD_DOC_JSON_SCHEMA, BD_DOC_SYSTEM_INSTRUCTION } from './gemini-schema';
import { normalizeExtractedData, type ExtractedPersonData } from './normalize-bd-doc';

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
export type ScanPassUsed = 'fast' | 'accurate-retry' | 'fallback';

export interface ScanExtractionResult {
  data: ExtractedPersonData;
  meta: {
    elapsedMs: number;
    passUsed: ScanPassUsed;
    modelUsed: string;
  };
}

export class AiProviderError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode = 500) {
    super(message);
    this.name = 'AiProviderError';
    this.statusCode = statusCode;
  }
}

function isTransientStatus(err: unknown): boolean {
  const status =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : NaN;
  if ([408, 429, 500, 502, 503, 504].includes(status)) return true;
  const msg = err instanceof Error ? err.message.toLowerCase() : '';
  return (
    msg.includes('503') ||
    msg.includes('429') ||
    msg.includes('timeout') ||
    msg.includes('aborted') ||
    msg.includes('high demand') ||
    msg.includes('rate limit') ||
    msg.includes('temporarily unavailable')
  );
}

function parseJsonSafe(rawText: string): RawExtractionResult {
  const trimmed = rawText.trim();
  const withoutFences = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const parsed = JSON.parse(withoutFences);
  return RawExtractionSchema.parse(parsed);
}

async function runGeminiPass(
  apiKey: string,
  model: string,
  base64Image: string,
  mimeType: string,
  thinkingLevel: 'low' | 'medium',
  highResolution: boolean,
  timeoutMs: number
): Promise<RawExtractionResult> {
  const ai = new GoogleGenAI({ apiKey, apiVersion: 'v1beta' });

  const interaction = await ai.interactions.create(
    {
      model,
      store: false,
      system_instruction: BD_DOC_SYSTEM_INSTRUCTION,
      generation_config: {
        thinking_level: thinkingLevel,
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
          ...(highResolution ? { resolution: 'high' as const } : {}),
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
    throw new AiProviderError('ডকুমেন্ট থেকে কোনো টেক্সট পাওয়া যায়নি।', 422);
  }

  return parseJsonSafe(text);
}

async function runOpenAiCompatibleFallback(
  base64Image: string,
  mimeType: string
): Promise<RawExtractionResult> {
  const baseUrl = process.env.FALLBACK_API_BASE_URL?.trim();
  const apiKey = process.env.FALLBACK_API_KEY?.trim();
  const model = process.env.FALLBACK_MODEL?.trim() || 'gemini-4-hydrogen';

  if (!baseUrl || !apiKey) {
    throw new AiProviderError('ফলব্যাক API কনফিগার করা নেই।', 503);
  }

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
      max_tokens: 320,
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

  if (!response.ok) {
    throw new AiProviderError('ফলব্যাক সার্ভিস থেকে সাড়া পাওয়া যায়নি।', response.status);
  }

  const json = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = json.choices?.[0]?.message?.content;
  if (!content) {
    throw new AiProviderError('ফলব্যাক সার্ভিস খালি উত্তর দিয়েছে।', 502);
  }

  return parseJsonSafe(content);
}

function toFriendlyError(err: unknown): AiProviderError {
  const status =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : err instanceof AiProviderError
        ? err.statusCode
        : 500;

  if (status === 401 || status === 403) {
    return new AiProviderError(
      'Gemini API কী সঠিক নয় বা অনুমতি নেই। অনুগ্রহ করে API কী যাচাই করুন।',
      401
    );
  }
  if (status === 429) {
    return new AiProviderError(
      'API লিমিট সাময়িকভাবে পূর্ণ হয়েছে। কয়েক সেকেন্ড পর আবার চেষ্টা করুন।',
      429
    );
  }
  if (status === 503 || status === 502 || status === 504 || status === 408) {
    return new AiProviderError(
      'AI সার্ভারে এখন অতিরিক্ত চাপ রয়েছে। একটু পর আবার চেষ্টা করুন।',
      503
    );
  }
  return new AiProviderError(
    'ছবিটি স্পষ্টভাবে পড়া যায়নি। অনুগ্রহ করে পরিষ্কার ও সোজা ছবি দিয়ে আবার চেষ্টা করুন।',
    422
  );
}

export async function extractBdDocumentWithAi(
  base64Image: string,
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp',
  padZero = true
): Promise<ScanExtractionResult> {
  const t0 = Date.now();
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new AiProviderError(
      'সার্ভারে GEMINI_API_KEY কনফিগার করা নেই। অনুগ্রহ করে .env.local ফাইলে কী যোগ করুন।',
      500
    );
  }

  // Tier 1: Ultra-Fast Pass (gemini-3.5-flash-lite with low thinking)
  try {
    const fastRaw = await runGeminiPass(
      apiKey,
      'gemini-3.5-flash-lite',
      base64Image,
      mimeType,
      'low',
      false,
      12000
    );
    let normalized = normalizeExtractedData(fastRaw, padZero);
    let passUsed: ScanPassUsed = 'fast';
    let modelUsed = 'gemini-3.5-flash-lite';

    // Tier 2: Auto-Verify Retry ONLY if warnings exist or critical fields are missing
    if (normalized.warnings.length > 0 || !normalized.idNumber || !normalized.banglaName) {
      for (const [retryModel, retryThinking, retryTimeout] of [
        ['gemini-4-hydrogen', 'medium', 10000],
        ['gemini-3.5-flash-lite', 'medium', 14000],
      ] as const) {
        try {
          const retryRaw = await runGeminiPass(
            apiKey,
            retryModel,
            base64Image,
            mimeType,
            retryThinking,
            true,
            retryTimeout
          );
          const retryNormalized = normalizeExtractedData(retryRaw, padZero);
          const fastScore =
            normalized.warnings.length * 10 +
            (normalized.idNumber ? 0 : 5) +
            (normalized.banglaName ? 0 : 5);
          const retryScore =
            retryNormalized.warnings.length * 10 +
            (retryNormalized.idNumber ? 0 : 5) +
            (retryNormalized.banglaName ? 0 : 5);

          if (retryScore <= fastScore) {
            normalized = retryNormalized;
            passUsed = 'accurate-retry';
            modelUsed = retryModel;
          }
          break;
        } catch (retryErr) {
          if (!isTransientStatus(retryErr)) break;
        }
      }
    }

    return {
      data: normalized,
      meta: {
        elapsedMs: Date.now() - t0,
        passUsed,
        modelUsed,
      },
    };
  } catch (primaryErr) {
    // Fallback to OpenAI-compatible proxy if configured
    if (
      isTransientStatus(primaryErr) &&
      process.env.FALLBACK_API_BASE_URL?.trim() &&
      process.env.FALLBACK_API_KEY?.trim()
    ) {
      try {
        const raw = await runOpenAiCompatibleFallback(base64Image, mimeType);
        return {
          data: normalizeExtractedData(raw, padZero),
          meta: {
            elapsedMs: Date.now() - t0,
            passUsed: 'fallback',
            modelUsed: process.env.FALLBACK_MODEL?.trim() || 'fallback',
          },
        };
      } catch (fallbackErr) {
        throw toFriendlyError(fallbackErr);
      }
    }

    throw toFriendlyError(primaryErr);
  }
}
