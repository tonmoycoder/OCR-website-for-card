import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MediaResolution, ThinkingLevel } from '@google/genai';

const mockGenerateContent = vi.fn();

vi.mock('@google/genai', async () => {
  const actual = await vi.importActual<typeof import('@google/genai')>('@google/genai');
  class MockGoogleGenAI {
    models = {
      generateContent: mockGenerateContent,
    };
  }
  return {
    ...actual,
    GoogleGenAI: MockGoogleGenAI,
  };
});

import {
  buildGroundedPrompt,
  buildThinkingConfig,
  buildVisionPrompt,
  buildVisionSchema,
  CASCADE_DEADLINE_MS,
  classifyProviderError,
  clearProviderCooldowns,
  DEEP_MODEL_CASCADE,
  extractBdDocumentWithAi,
  FAST_MODEL_CASCADE,
  parseGeminiJsonSafe,
} from '../vision-engine';

const BANNED_SAMPLE_NAMES = [
  'নাইম',
  'বদর',
  'জামিলা',
  'রজব',
  'নারগিছ',
  'নারগিস',
  'মছেদ',
  'মোর্শেদ',
  'খাতুন',
  'আক্তার',
  'ইসলাম',
  'রহমান',
  'সুরস',
  'সুরেশ',
  'হাবিবুর',
  'জান্নাতুল',
  'রাসেল',
  'লাবনী',
  'শিমুল',
  'জামাল',
  'বেলী',
  'চাঁদ',
  'খোদেজা',
  'সহিব',
  'ওয়ালিদ',
  'আনারুল',
  'ফাতেমা',
  'মতিয়ার',
  'মন্ডল',
  'NAIM',
  'BADUR',
  'MOSAD',
  'NARGIS',
  'KHATUN',
  'HABIBUR',
  'JANNATUL',
  'RASEL',
  'LABONI',
  'SHIMUL',
  'JAMAL',
  'KHODEJA',
];

describe('lib/gemini-schema.ts zero-hallucination prompt & dynamic schema', () => {
  it('contains zero hardcoded Bangladeshi personal names in prompts and schema', () => {
    const promptCompact = buildGroundedPrompt(false);
    const promptFull = buildGroundedPrompt(true);
    const schemaCompact = JSON.stringify(buildVisionSchema(false));
    const schemaFull = JSON.stringify(buildVisionSchema(true));

    expect(buildVisionPrompt(false)).toBe(promptCompact);

    for (const surface of [promptCompact, promptFull, schemaCompact, schemaFull]) {
      for (const banned of BANNED_SAMPLE_NAMES) {
        expect(surface.toUpperCase()).not.toContain(banned.toUpperCase());
      }
    }

    // Structural labels and prefix mappings remain intact
    expect(promptCompact).toContain('Mother ("মাতা") is printed ABOVE Father ("পিতা")');
    expect(promptCompact).toContain('boxedDigitsSpaced');
    expect(promptFull).toContain('মোঃ->MD');
    expect(promptFull).toContain('ALL CAPS');
  });

  it('includes boxedDigitsSpaced always and toggles parent English fields dynamically in properties and required', () => {
    const parentEnglishKeys = [
      'fatherNameEnglish',
      'isFatherEnglishGenerated',
      'motherNameEnglish',
      'isMotherEnglishGenerated',
    ];

    const compact = buildVisionSchema(false);
    expect(compact.required).toContain('boxedDigitsSpaced');
    expect(compact.properties).toHaveProperty('boxedDigitsSpaced');
    for (const key of parentEnglishKeys) {
      expect(compact.required).not.toContain(key);
      expect(compact.properties).not.toHaveProperty(key);
    }

    const full = buildVisionSchema(true);
    expect(full.required).toContain('boxedDigitsSpaced');
    expect(full.properties).toHaveProperty('boxedDigitsSpaced');
    for (const key of parentEnglishKeys) {
      expect(full.required).toContain(key);
      expect(full.properties).toHaveProperty(key);
    }
  });
});

describe('lib/vision-engine.ts model cascades, thinking config, cooldowns, and JSON recovery', () => {
  beforeEach(() => {
    mockGenerateContent.mockReset();
    clearProviderCooldowns();
    process.env.GEMINI_API_KEY = 'AQ.test-key-placeholder';
    delete process.env.GEMINI_API_KEYS;
    delete process.env.GOOGLE_CLOUD_VISION_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.OCR_SPACE_API_KEY;
    delete process.env.FALLBACK_API_BASE_URL;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('uses thinkingBudget for gemini-2.5* and thinkingLevel for 3.x/4.x models', () => {
    expect(buildThinkingConfig('gemini-2.5-flash', false)).toEqual({ thinkingBudget: 0 });
    expect(buildThinkingConfig('gemini-2.5-flash', true)).toEqual({ thinkingBudget: 512 });
    expect(buildThinkingConfig('gemini-2.5-flash-lite', false)).toEqual({ thinkingBudget: 0 });
    expect(buildThinkingConfig('gemini-2.5-flash-lite', true)).toEqual({ thinkingBudget: 512 });

    expect(buildThinkingConfig('gemini-3-flash-preview', false)).toEqual({
      thinkingLevel: ThinkingLevel.LOW,
    });
    expect(buildThinkingConfig('gemini-3-flash-preview', true)).toEqual({
      thinkingLevel: ThinkingLevel.MEDIUM,
    });
    expect(buildThinkingConfig('gemini-3.5-flash-lite', false)).toEqual({
      thinkingLevel: ThinkingLevel.LOW,
    });
    expect(buildThinkingConfig('gemini-3.5-flash-lite', true)).toEqual({
      thinkingLevel: ThinkingLevel.MEDIUM,
    });
    expect(buildThinkingConfig('gemini-4-hydrogen', false)).toEqual({
      thinkingLevel: ThinkingLevel.LOW,
    });
    expect(buildThinkingConfig('gemini-4-hydrogen', true)).toEqual({
      thinkingLevel: ThinkingLevel.MEDIUM,
    });
  });

  it('passes temperature 0, high media resolution, dynamic maxOutputTokens, and thinkingConfig to Gemini', async () => {
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify({
        documentType: 'NID',
        unionName: '',
        banglaName: 'মোঃ টেস্ট নাম',
        englishName: 'MD TEST NAME',
        isEnglishNameGenerated: false,
        fatherNameBangla: 'মোঃ পিতার নাম',
        fatherNameEnglish: 'MD FATHER NAME',
        isFatherEnglishGenerated: false,
        motherNameBangla: 'মোছাঃ মাতার নাম',
        motherNameEnglish: 'MST MOTHER NAME',
        isMotherEnglishGenerated: false,
        dob: '10/06/1971',
        boxedDigitsSpaced: '',
        idNumber: '3751281308',
      }),
    });

    await extractBdDocumentWithAi('AAAA', 'image/jpeg', {
      deepScan: false,
      includeParentEnglish: false,
    });
    const compactCall = mockGenerateContent.mock.calls[0][0];
    expect(compactCall.config.temperature).toBe(0);
    expect(compactCall.config.maxOutputTokens).toBe(480);
    expect(compactCall.config.mediaResolution).toBe(MediaResolution.MEDIA_RESOLUTION_HIGH);
    expect(compactCall.config.thinkingConfig).toEqual({ thinkingLevel: ThinkingLevel.LOW });
    expect(compactCall.config.responseSchema.required).not.toContain('fatherNameEnglish');

    mockGenerateContent.mockClear();
    await extractBdDocumentWithAi('AAAA', 'image/jpeg', {
      deepScan: true,
      includeParentEnglish: true,
    });
    const deepFullCall = mockGenerateContent.mock.calls[0][0];
    expect(deepFullCall.config.maxOutputTokens).toBe(768);
    expect(deepFullCall.config.thinkingConfig).toEqual({ thinkingLevel: ThinkingLevel.MEDIUM });
    expect(deepFullCall.config.responseSchema.required).toContain('fatherNameEnglish');
  });

  it('defines fast and deep cascades with fallback coverage', () => {
    expect(FAST_MODEL_CASCADE).toEqual([
      'gemini-3-flash-preview',
      'gemini-2.5-flash',
      'gemini-2.5-flash-lite',
      'gemini-3.5-flash-lite',
      'gemini-4-hydrogen',
    ]);
    expect(DEEP_MODEL_CASCADE).toEqual([
      'gemini-3-flash-preview',
      'gemini-2.5-flash',
      'gemini-4-hydrogen',
      'gemini-3.5-flash-lite',
      'gemini-2.5-flash-lite',
    ]);
  });

  it('recovers boxedDigitsSpaced in parseGeminiJsonSafe and classifies 404 errors', () => {
    const truncated =
      '```json\n{"documentType":"BIRTH_CERT_OLD","banglaName":"মোঃ টেস্ট","dob":"23/01/2015","boxedDigitsSpaced":"2 0 1 5 1 8 1 2 3 2 3 1 0 2 7 8 5","idNumber":"2015181232310278';
    const parsed = parseGeminiJsonSafe(truncated);
    expect(parsed.boxedDigitsSpaced).toBe('2 0 1 5 1 8 1 2 3 2 3 1 0 2 7 8 5');
    expect(parsed.idNumber).toBe('2015181232310278');

    const notFound = classifyProviderError({ status: 404, message: 'models/gemini-2.5-flash is not found' });
    expect(notFound.kind).toBe('not_found');
    expect(notFound.status).toBe(404);
  });

  it('cools down 404 (key, model) pairs without consuming transient attempts and reaches gemini-3.5-flash-lite', async () => {
    mockGenerateContent.mockImplementation(async ({ model }: { model: string }) => {
      if (
        model === 'gemini-3-flash-preview' ||
        model === 'gemini-2.5-flash' ||
        model === 'gemini-2.5-flash-lite'
      ) {
        const err = new Error(`Model ${model} not found`) as Error & { status: number };
        err.status = 404;
        throw err;
      }
      return {
        text: JSON.stringify({
          documentType: 'BIRTH_CERT_OLD',
          unionName: '৫নং বেগমপুর ইউনিয়ন পরিষদ',
          banglaName: 'মোঃ টেস্ট নাম',
          englishName: '',
          isEnglishNameGenerated: true,
          fatherNameBangla: 'মোঃ পিতার নাম',
          motherNameBangla: 'মোছাঃ মাতার নাম',
          dob: '23/01/2015',
          boxedDigitsSpaced: '2 0 1 5 1 8 1 2 3 2 3 1 0 2 7 8 5',
          idNumber: '2015181232310278',
        }),
      };
    });

    const first = await extractBdDocumentWithAi('AAAA', 'image/jpeg', {
      includeParentEnglish: false,
    });
    expect(first.meta.modelUsed).toBe('gemini-3.5-flash-lite');
    expect(first.data.idNumber).toBe('20151812323102785');
    expect(mockGenerateContent).toHaveBeenCalledTimes(4);

    // Second scan skips the three 404 pairs in 0ms and calls gemini-3.5-flash-lite directly
    mockGenerateContent.mockClear();
    const second = await extractBdDocumentWithAi('AAAA', 'image/jpeg', {
      includeParentEnglish: false,
    });
    expect(second.meta.modelUsed).toBe('gemini-3.5-flash-lite');
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    expect(mockGenerateContent.mock.calls[0][0].model).toBe('gemini-3.5-flash-lite');
  });

  it('reaches gemini-4-hydrogen after 4 consecutive 404s and isolates 404 cooldowns per (key, model)', async () => {
    // 4 consecutive 404s (> MAX_TRANSIENT_ATTEMPTS=3) still reach gemini-4-hydrogen
    mockGenerateContent.mockImplementation(async ({ model }: { model: string }) => {
      if (model !== 'gemini-4-hydrogen') {
        throw Object.assign(new Error(`Model ${model} not found`), { status: 404 });
      }
      return {
        text: JSON.stringify({
          documentType: 'NID',
          banglaName: 'মোঃ টেস্ট নাম',
          englishName: 'MD TEST NAME',
          isEnglishNameGenerated: false,
          fatherNameBangla: 'মোঃ পিতার নাম',
          motherNameBangla: 'মোছাঃ মাতার নাম',
          dob: '10/06/1971',
          boxedDigitsSpaced: '',
          idNumber: '3751281308',
        }),
      };
    });

    const reachedHydrogen = await extractBdDocumentWithAi('AAAA', 'image/jpeg');
    expect(reachedHydrogen.meta.modelUsed).toBe('gemini-4-hydrogen');
    expect(mockGenerateContent).toHaveBeenCalledTimes(5);

    // Per (key, model) isolation: key:0 404 cooldown does NOT block key:1 from using gemini-3-flash-preview
    clearProviderCooldowns();
    process.env.GEMINI_API_KEYS = 'AQ.key-one,AIzaKey-two';
    delete process.env.GEMINI_API_KEY;
    mockGenerateContent.mockReset();

    let calls = 0;
    mockGenerateContent.mockImplementation(async ({ model }: { model: string }) => {
      calls += 1;
      if (calls <= 5) {
        throw Object.assign(new Error(`404 for key1 ${model}`), { status: 404 });
      }
      return {
        text: JSON.stringify({
          documentType: 'NID',
          banglaName: 'মোঃ টেস্ট নাম',
          englishName: 'MD TEST NAME',
          isEnglishNameGenerated: false,
          fatherNameBangla: 'মোঃ পিতার নাম',
          motherNameBangla: 'মোছাঃ মাতার নাম',
          dob: '10/06/1971',
          boxedDigitsSpaced: '',
          idNumber: '3751281308',
        }),
      };
    });

    const keyTwoResult = await extractBdDocumentWithAi('AAAA', 'image/jpeg');
    expect(keyTwoResult.meta.keyIndexUsed).toBe(2);
    expect(keyTwoResult.meta.modelUsed).toBe('gemini-3-flash-preview');
  });

  it('handles 429 quota cooldowns and 401 auth key cooldowns cleanly', async () => {
    // 401 on key1 cools down key:0 (without consuming MAX_TRANSIENT_ATTEMPTS) and advances to key2
    process.env.GEMINI_API_KEYS = 'AQ.bad-key,AQ.good-key';
    delete process.env.GEMINI_API_KEY;
    let firstKeyRejected = false;
    mockGenerateContent.mockImplementation(async () => {
      if (!firstKeyRejected) {
        firstKeyRejected = true;
        throw Object.assign(new Error('API_KEY_INVALID'), { status: 401 });
      }
      return {
        text: JSON.stringify({
          documentType: 'NID',
          banglaName: 'মোঃ টেস্ট নাম',
          englishName: 'MD TEST NAME',
          isEnglishNameGenerated: false,
          fatherNameBangla: 'মোঃ পিতার নাম',
          motherNameBangla: 'মোছাঃ মাতার নাম',
          dob: '10/06/1971',
          boxedDigitsSpaced: '',
          idNumber: '3751281308',
        }),
      };
    });

    const authFallback = await extractBdDocumentWithAi('AAAA', 'image/jpeg');
    expect(authFallback.meta.keyIndexUsed).toBe(2);
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);

    // Next call skips cooled-down key:0 immediately
    mockGenerateContent.mockClear();
    const cachedKeySkip = await extractBdDocumentWithAi('AAAA', 'image/jpeg');
    expect(cachedKeySkip.meta.keyIndexUsed).toBe(2);
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);

    // 429 cools down key:model and stops after MAX_TRANSIENT_ATTEMPTS (3) with QUOTA_EXCEEDED
    clearProviderCooldowns();
    delete process.env.GEMINI_API_KEYS;
    process.env.GEMINI_API_KEY = 'AQ.quota-key';
    mockGenerateContent.mockReset();
    mockGenerateContent.mockRejectedValue(
      Object.assign(new Error('RESOURCE_EXHAUSTED: Quota exceeded'), { status: 429 })
    );

    await expect(extractBdDocumentWithAi('AAAA', 'image/jpeg')).rejects.toMatchObject({
      code: 'QUOTA_EXCEEDED',
      statusCode: 429,
    });
    expect(mockGenerateContent).toHaveBeenCalledTimes(3);

    // Immediate next scan skips the 3 cooled-down models and tries the 4th model
    mockGenerateContent.mockClear();
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify({
        documentType: 'NID',
        banglaName: 'মোঃ টেস্ট নাম',
        englishName: 'MD TEST NAME',
        isEnglishNameGenerated: false,
        fatherNameBangla: 'মোঃ পিতার নাম',
        motherNameBangla: 'মোছাঃ মাতার নাম',
        dob: '10/06/1971',
        boxedDigitsSpaced: '',
        idNumber: '3751281308',
      }),
    });
    const afterQuotaCooldown = await extractBdDocumentWithAi('AAAA', 'image/jpeg');
    expect(afterQuotaCooldown.meta.modelUsed).toBe('gemini-3.5-flash-lite');
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
  });

  it('enforces CASCADE_DEADLINE_MS clamping and stops when remaining budget < 2500ms', async () => {
    expect(CASCADE_DEADLINE_MS).toBe(22_000);

    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);

    // Simulate first attempt consuming 20,000ms (leaving 2,000ms < 2,500ms budget)
    mockGenerateContent.mockImplementationOnce(async () => {
      now += 20_000;
      throw Object.assign(new Error('503 Service Unavailable'), { status: 503 });
    });

    await expect(extractBdDocumentWithAi('AAAA', 'image/jpeg')).rejects.toMatchObject({
      code: 'UPSTREAM_BUSY',
      statusCode: 502,
    });
    // Must stop immediately after 1st attempt because remainingMs (2000ms) < MIN_REMAINING_BUDGET_MS (2500ms)
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
  });

  it('never mentions removed offline OCR in Bangla error messages', async () => {
    mockGenerateContent.mockRejectedValue(
      Object.assign(new Error('API_KEY_INVALID'), { status: 401 })
    );

    await expect(extractBdDocumentWithAi('AAAA', 'image/jpeg')).rejects.toMatchObject({
      code: 'INVALID_KEY',
      statusCode: 401,
    });

    try {
      await extractBdDocumentWithAi('AAAA', 'image/jpeg');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      expect(msg).not.toMatch(/অফলাইন|offline|tesseract/i);
    }
  });
});
