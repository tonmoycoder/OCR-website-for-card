import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { BD_DOC_JSON_SCHEMA, BD_DOC_SYSTEM_INSTRUCTION } from './gemini-schema';
import type { ExtractedPersonData } from './normalize-bd-doc';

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

const PRIMARY_MODELS = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'] as const;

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

async function runGeminiInteraction(
  apiKey: string,
  model: string,
  base64Image: string,
  mimeType: string
): Promise<RawExtractionResult> {
  const ai = new GoogleGenAI({ apiKey, apiVersion: 'v1beta' });

  const interaction = await ai.interactions.create(
    {
      model,
      store: false,
      system_instruction: BD_DOC_SYSTEM_INSTRUCTION,
      generation_config: {
        thinking_level: 'medium',
      },
      input: [
        {
          type: 'text',
          text: 'Extract all Bangladeshi NID or Birth Registration fields from this document image and return strict JSON.',
        },
        {
          type: 'image',
          data: base64Image,
          mime_type: mimeType,
          resolution: 'high',
        },
      ],
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: BD_DOC_JSON_SCHEMA as unknown as Record<string, unknown>,
      },
    },
    model === 'gemini-4-hydrogen' ? { timeout: 12000, maxRetries: 0 } : { timeout: 30000 }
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
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: BD_DOC_SYSTEM_INSTRUCTION },
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: 'Extract all fields from this Bangladeshi NID or Birth Registration Certificate as JSON matching: documentType, banglaName, englishName, isEnglishNameGenerated, fatherName, motherName, dob, idNumber.',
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

export async function extractBdDocumentWithAi(
  base64Image: string,
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp'
): Promise<{ raw: Partial<ExtractedPersonData>; modelUsed: string }> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new AiProviderError(
      'সার্ভারে GEMINI_API_KEY কনফিগার করা নেই। অনুগ্রহ করে .env.local ফাইলে কী যোগ করুন।',
      500
    );
  }

  let lastError: unknown = null;

  for (const model of PRIMARY_MODELS) {
    try {
      const raw = await runGeminiInteraction(apiKey, model, base64Image, mimeType);
      return { raw, modelUsed: model };
    } catch (err) {
      lastError = err;
      if (!isTransientStatus(err)) {
        break;
      }
    }
  }

  if (process.env.FALLBACK_API_BASE_URL?.trim() && process.env.FALLBACK_API_KEY?.trim()) {
    try {
      const raw = await runOpenAiCompatibleFallback(base64Image, mimeType);
      return {
        raw,
        modelUsed: process.env.FALLBACK_MODEL?.trim() || 'fallback',
      };
    } catch (fallbackErr) {
      lastError = fallbackErr;
    }
  }

  const status =
    typeof lastError === 'object' && lastError !== null && 'status' in lastError
      ? Number((lastError as { status?: unknown }).status)
      : lastError instanceof AiProviderError
        ? lastError.statusCode
        : 500;

  if (status === 401 || status === 403) {
    throw new AiProviderError(
      'Gemini API কী সঠিক নয় বা অনুমতি নেই। অনুগ্রহ করে API কী যাচাই করুন।',
      401
    );
  }
  if (status === 429) {
    throw new AiProviderError(
      'API লিমিট সাময়িকভাবে পূর্ণ হয়েছে। কয়েক সেকেন্ড পর আবার চেষ্টা করুন।',
      429
    );
  }
  if (status === 503 || status === 502 || status === 504) {
    throw new AiProviderError(
      'AI সার্ভারে এখন অতিরিক্ত চাপ রয়েছে। একটু পর আবার চেষ্টা করুন।',
      503
    );
  }

  throw new AiProviderError(
    'ছবিটি স্পষ্টভাবে পড়া যায়নি। অনুগ্রহ করে পরিষ্কার ও সোজা ছবি দিয়ে আবার চেষ্টা করুন।',
    422
  );
}
