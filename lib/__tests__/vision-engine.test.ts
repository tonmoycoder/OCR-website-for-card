import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockExtractWithSarvamVision,
  mockStructureOcrTextWithSarvam,
  mockTransliterateWithSarvam,
} = vi.hoisted(() => ({
  mockExtractWithSarvamVision: vi.fn(),
  mockStructureOcrTextWithSarvam: vi.fn(),
  mockTransliterateWithSarvam: vi.fn(),
}));

vi.mock('../sarvam-ocr', async () => {
  const actual = await vi.importActual<typeof import('../sarvam-ocr')>('../sarvam-ocr');
  return {
    ...actual,
    extractWithSarvamVision: mockExtractWithSarvamVision,
    structureOcrTextWithSarvam: mockStructureOcrTextWithSarvam,
    transliterateWithSarvam: mockTransliterateWithSarvam,
  };
});

import { callGeminiNativeRest, collectGeminiApiKeys } from '../api-keys';
import {
  buildGroundedPrompt,
  buildThinkingConfig,
  buildVisionPrompt,
  buildVisionSchema,
  CASCADE_DEADLINE_MS,
  classifyProviderError,
  clearProviderCooldowns,
  collectGeminiKeys,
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

function makeGeminiOkResponse(payloadObj: Record<string, unknown>) {
  return new Response(
    JSON.stringify({
      candidates: [
        {
          content: {
            parts: [{ text: JSON.stringify(payloadObj) }],
          },
        },
      ],
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
}

function makeGeminiErrResponse(status: number, message: string) {
  return new Response(
    JSON.stringify({
      error: { code: status, message },
    }),
    { status, headers: { 'Content-Type': 'application/json' } }
  );
}

function extractModelFromUrl(url: string): string {
  const m = url.match(/\/models\/([^:]+):generateContent/);
  return m ? decodeURIComponent(m[1]) : '';
}

function extractHeaderKey(init?: RequestInit): string {
  const headers = init?.headers as Record<string, string> | undefined;
  return headers?.['x-goog-api-key'] ?? headers?.['X-Goog-Api-Key'] ?? '';
}

function clearEnvKeys() {
  delete process.env.GEMINI_API_KEYS;
  delete process.env.GEMINI_API_KEY;
  for (let i = 1; i <= 10; i += 1) {
    delete process.env[`GEMINI_API_KEY_${i}`];
  }
  delete process.env.SARVAM_API_KEY;
  delete process.env.GOOGLE_CLOUD_VISION_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.OCR_SPACE_API_KEY;
  delete process.env.FALLBACK_API_BASE_URL;
  delete process.env.FALLBACK_API_KEY;
}

describe('lib/gemini-schema.ts zero-hallucination prompt, dynamic schema & propertyOrdering', () => {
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

    expect(promptCompact).toContain('Mother ("মাতা") is printed ABOVE Father ("পিতা")');
    expect(promptCompact).toContain('boxedDigitsSpaced');
    expect(promptCompact).toContain('৪ is Bengali 4 and ৮ is Bengali 8');
    expect(promptFull).toContain('মোঃ->MD');
    expect(promptFull).toContain('ALL CAPS');
  });

  it('orders grounding fields strictly before final fields and toggles parent English fields dynamically', () => {
    const groundingFields = [
      'detectedScript',
      'rawIdDigitsOriginalScript',
      'rawDobOriginalScript',
      'dobInWords',
      'boxedDigitsSpaced',
    ];
    const parentEnglishKeys = [
      'fatherNameEnglish',
      'isFatherEnglishGenerated',
      'motherNameEnglish',
      'isMotherEnglishGenerated',
    ];

    const compact = buildVisionSchema(false);
    expect(compact.propertyOrdering.slice(0, groundingFields.length)).toEqual(groundingFields);
    expect(compact.propertyOrdering.indexOf('dobInWords')).toBeLessThan(
      compact.propertyOrdering.indexOf('dob')
    );
    expect(compact.propertyOrdering.indexOf('rawIdDigitsOriginalScript')).toBeLessThan(
      compact.propertyOrdering.indexOf('idNumber')
    );
    for (const key of parentEnglishKeys) {
      expect(compact.required).not.toContain(key);
      expect(compact.properties).not.toHaveProperty(key);
      expect(compact.propertyOrdering).not.toContain(key);
    }

    const full = buildVisionSchema(true);
    expect(full.propertyOrdering.slice(0, groundingFields.length)).toEqual(groundingFields);
    for (const key of parentEnglishKeys) {
      expect(full.required).toContain(key);
      expect(full.properties).toHaveProperty(key);
      expect(full.propertyOrdering).toContain(key);
    }
  });
});

describe('lib/api-keys.ts key collection & native REST transport', () => {
  beforeEach(() => {
    clearEnvKeys();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('collectGeminiApiKeys (and collectGeminiKeys alias) reads and deduplicates GEMINI_API_KEYS, GEMINI_API_KEY, and GEMINI_API_KEY_1..10', () => {
    process.env.GEMINI_API_KEYS = ' key-a , key-b , key-a ';
    process.env.GEMINI_API_KEY = 'key-b';
    process.env.GEMINI_API_KEY_1 = 'key-c';
    process.env.GEMINI_API_KEY_2 = 'key-a';
    process.env.GEMINI_API_KEY_10 = 'key-d';

    expect(collectGeminiKeys).toBe(collectGeminiApiKeys);
    expect(collectGeminiApiKeys()).toEqual(['key-a', 'key-b', 'key-c', 'key-d']);
  });

  it('callGeminiNativeRest sends x-goog-api-key header (never in URL) and aborts on timeout', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      expect(url).toBe(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash-preview:generateContent'
      );
      expect(url).not.toContain('AQ.secret-key-test');
      expect(extractHeaderKey(init)).toBe('AQ.secret-key-test');
      return makeGeminiOkResponse({ documentType: 'NID', idNumber: '3751281308' });
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await callGeminiNativeRest({
      apiKey: 'AQ.secret-key-test',
      model: 'gemini-3-flash-preview',
      contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
      timeoutMs: 5_000,
    });
    expect(res.ok).toBe(true);
    expect(res.status).toBe(200);
    expect(JSON.parse(res.text)).toEqual({ documentType: 'NID', idNumber: '3751281308' });

    // AbortController timeout path
    vi.useFakeTimers();
    const hangingFetch = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortErr = new Error('The operation was aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        })
    );
    vi.stubGlobal('fetch', hangingFetch);

    const timeoutPromise = callGeminiNativeRest({
      apiKey: 'AQ.secret-key-test',
      model: 'gemini-3-flash-preview',
      contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
      timeoutMs: 1_000,
    });
    await vi.advanceTimersByTimeAsync(1_050);
    const timeoutRes = await timeoutPromise;
    expect(timeoutRes.ok).toBe(false);
    expect(timeoutRes.status).toBe(408);
    expect(timeoutRes.errorMessage).toContain('REQUEST_TIMEOUT_1000MS');
    expect(timeoutRes.errorMessage).not.toContain('AQ.secret-key-test');
  });
});

describe('lib/vision-engine.ts native REST cascades, cooldowns, Sarvam failover & JSON recovery', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    clearEnvKeys();
    clearProviderCooldowns();
    fetchMock.mockReset();
    mockExtractWithSarvamVision.mockReset();
    mockStructureOcrTextWithSarvam.mockReset();
    mockTransliterateWithSarvam.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    process.env.GEMINI_API_KEY = 'AQ.test-key-placeholder';
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('never disables thinkingBudget on gemini-2.5* (512/1024) and uses MEDIUM/HIGH on gemini-3*', () => {
    expect(buildThinkingConfig('gemini-2.5-flash', false)).toEqual({ thinkingBudget: 512 });
    expect(buildThinkingConfig('gemini-2.5-flash', true)).toEqual({ thinkingBudget: 1024 });
    expect(buildThinkingConfig('gemini-2.5-pro', false)).toEqual({ thinkingBudget: 512 });
    expect(buildThinkingConfig('gemini-2.5-pro', true)).toEqual({ thinkingBudget: 1024 });

    expect(buildThinkingConfig('gemini-3-flash-preview', false)).toEqual({
      thinkingLevel: 'MEDIUM',
    });
    expect(buildThinkingConfig('gemini-3-flash-preview', true)).toEqual({
      thinkingLevel: 'HIGH',
    });
  });

  it('defines exact FAST_MODEL_CASCADE and DEEP_MODEL_CASCADE', () => {
    expect(FAST_MODEL_CASCADE).toEqual([
      'gemini-3.5-flash-lite',
      'gemini-3-flash-preview',
      'gemini-2.5-flash',
    ]);
    expect(DEEP_MODEL_CASCADE).toEqual([
      'gemini-3-flash-preview',
      'gemini-3.5-flash-lite',
      'gemini-2.5-pro',
      'gemini-2.5-flash',
    ]);
  });

  it('omits temperature on Gemini 3+ and sets per-part MEDIA_RESOLUTION_ULTRA_HIGH with 400 fallback to HIGH', async () => {
    fetchMock.mockImplementation(async () =>
      makeGeminiOkResponse({
        detectedScript: 'BILINGUAL',
        rawIdDigitsOriginalScript: '375 128 1308',
        rawDobOriginalScript: '10 Jun 1971',
        dobInWords: '',
        boxedDigitsSpaced: '',
        documentType: 'NID',
        unionName: '',
        banglaName: 'মোঃ টেস্ট নাম',
        englishName: 'MD TEST NAME',
        isEnglishNameGenerated: false,
        isBanglaNameGenerated: false,
        fatherNameBangla: 'মোঃ পিতার নাম',
        isFatherBanglaGenerated: false,
        motherNameBangla: 'মোছাঃ মাতার নাম',
        isMotherBanglaGenerated: false,
        dob: '10/06/1971',
        idNumber: '3751281308',
      })
    );

    await extractBdDocumentWithAi('AAAA', 'image/jpeg', {
      deepScan: false,
      includeParentEnglish: false,
    });
    const compactBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(compactBody.generationConfig.temperature).toBeUndefined();
    expect(compactBody.contents[0].parts[0].mediaResolution).toEqual({
      level: 'MEDIA_RESOLUTION_ULTRA_HIGH',
    });
    expect(compactBody.generationConfig.mediaResolution).toBeUndefined();
    expect(compactBody.generationConfig.maxOutputTokens).toBe(4096);
    expect(compactBody.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'MEDIUM' });
    expect(compactBody.generationConfig.responseSchema.required).not.toContain('fatherNameEnglish');

    // Graceful HTTP 400 fallback on ULTRA_HIGH -> caches model fallback to MEDIA_RESOLUTION_HIGH
    fetchMock.mockReset();
    fetchMock
      .mockImplementationOnce(async () =>
        makeGeminiErrResponse(400, 'Unknown name "level" at mediaResolution: INVALID_ARGUMENT')
      )
      .mockImplementationOnce(async () =>
        makeGeminiOkResponse({
          documentType: 'NID',
          banglaName: 'মোঃ টেস্ট নাম',
          englishName: 'MD TEST NAME',
          isEnglishNameGenerated: false,
          fatherNameBangla: 'মোঃ পিতার নাম',
          motherNameBangla: 'মোছাঃ মাতার নাম',
          dob: '10/06/1971',
          idNumber: '3751281308',
        })
      );

    await extractBdDocumentWithAi('AAAA', 'image/jpeg', {
      deepScan: true,
      includeParentEnglish: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const fallbackBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(fallbackBody.contents[0].parts[0].mediaResolution).toBeUndefined();
    expect(fallbackBody.generationConfig.mediaResolution).toBe('MEDIA_RESOLUTION_HIGH');
    expect(fallbackBody.generationConfig.maxOutputTokens).toBe(4096);
    expect(fallbackBody.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'HIGH' });
    expect(fallbackBody.generationConfig.responseSchema.required).toContain('fatherNameEnglish');
  });

  it('recovers all 7 new grounding/Bangla-generated fields in parseGeminiJsonSafe even on truncated JSON', () => {
    const truncated =
      '```json\n{"detectedScript":"ENGLISH_ONLY","rawIdDigitsOriginalScript":"২ ০ ১ ৪ ১ ৮ ১ ২ ৩ ২ ৩ ১ ৩ ২ ৬ ২ ১","rawDobOriginalScript":"২১ জুন ২০১৪","dobInWords":"একুশ জুন দুই হাজার চৌদ্দ","boxedDigitsSpaced":"2 0 1 4 1 8 1 2 3 2 3 1 3 2 6 2 1","documentType":"BIRTH_CERT_OLD","banglaName":"মোঃ টেস্ট","isBanglaNameGenerated":true,"isFatherBanglaGenerated":true,"isMotherBanglaGenerated":true,"dob":"21/06/2014","idNumber":"2014181232313262';
    const parsed = parseGeminiJsonSafe(truncated);
    expect(parsed.detectedScript).toBe('ENGLISH_ONLY');
    expect(parsed.rawIdDigitsOriginalScript).toBe('২ ০ ১ ৪ ১ ৮ ১ ২ ৩ ২ ৩ ১ ৩ ২ ৬ ২ ১');
    expect(parsed.rawDobOriginalScript).toBe('২১ জুন ২০১৪');
    expect(parsed.dobInWords).toBe('একুশ জুন দুই হাজার চৌদ্দ');
    expect(parsed.boxedDigitsSpaced).toBe('2 0 1 4 1 8 1 2 3 2 3 1 3 2 6 2 1');
    expect(parsed.isBanglaNameGenerated).toBe(true);
    expect(parsed.isFatherBanglaGenerated).toBe(true);
    expect(parsed.isMotherBanglaGenerated).toBe(true);
    expect(parsed.idNumber).toBe('2014181232313262');

    const notFound = classifyProviderError({ status: 404, message: 'models/gemini-2.5-flash is not found' });
    expect(notFound.kind).toBe('not_found');
    expect(notFound.status).toBe(404);
  });

  it('rotates key#1 -> key#2 on 429 across all models without aborting at MAX_TRANSIENT_ATTEMPTS and enforces 45s/5m cooldowns', async () => {
    process.env.GEMINI_API_KEYS = 'AQ.key-one,AQ.key-two';
    delete process.env.GEMINI_API_KEY;

    // Key#1 hits 429 on gemini-3.5-flash-lite -> rotates immediately to key#2 on top model
    fetchMock.mockImplementation(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const apiKey = extractHeaderKey(init);
      if (apiKey === 'AQ.key-one') {
        return makeGeminiErrResponse(429, 'RESOURCE_EXHAUSTED: Quota exceeded');
      }
      return makeGeminiOkResponse({
        documentType: 'NID',
        banglaName: 'মোঃ টেস্ট নাম',
        englishName: 'MD TEST NAME',
        isEnglishNameGenerated: false,
        fatherNameBangla: 'মোঃ পিতার নাম',
        motherNameBangla: 'মোছাঃ মাতার নাম',
        dob: '10/06/1971',
        idNumber: '3751281308',
      });
    });

    const rotated = await extractBdDocumentWithAi('AAAA', 'image/jpeg');
    expect(rotated.meta.providerUsed).toBe('gemini');
    expect(rotated.meta.keyIndexUsed).toBe(2);
    expect(rotated.meta.modelUsed).toBe('gemini-3.5-flash-lite');
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // 45s cooldown: immediate follow-up skips key#1 on gemini-3-flash-preview; after 45s it retries key#1
    vi.useFakeTimers({ now: 2_000_000 });
    clearProviderCooldowns();
    fetchMock.mockReset();

    let blockKey1 = true;
    fetchMock.mockImplementation(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const apiKey = extractHeaderKey(init);
      if (apiKey === 'AQ.key-one' && blockKey1) {
        return makeGeminiErrResponse(429, 'RESOURCE_EXHAUSTED');
      }
      return makeGeminiOkResponse({
        documentType: 'NID',
        banglaName: 'মোঃ টেস্ট নাম',
        englishName: 'MD TEST NAME',
        isEnglishNameGenerated: false,
        fatherNameBangla: 'মোঃ পিতার নাম',
        motherNameBangla: 'মোছাঃ মাতার নাম',
        dob: '10/06/1971',
        idNumber: '3751281308',
      });
    });

    const first429 = await extractBdDocumentWithAi('AAAA', 'image/jpeg');
    expect(first429.meta.keyIndexUsed).toBe(2);

    blockKey1 = false;
    fetchMock.mockClear();
    // At +30s (< 45s cooldown), key#1 is still cooling down on gemini-3-flash-preview -> uses key#2 directly
    vi.advanceTimersByTime(30_000);
    const duringCooldown = await extractBdDocumentWithAi('AAAA', 'image/jpeg');
    expect(duringCooldown.meta.keyIndexUsed).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // At +46s total (> 45s cooldown), key#1 is eligible again
    vi.advanceTimersByTime(16_000);
    fetchMock.mockClear();
    const afterCooldown = await extractBdDocumentWithAi('AAAA', 'image/jpeg');
    expect(afterCooldown.meta.keyIndexUsed).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 401 cools down key#1 for 5 minutes and rotates to key#2; 400 fast-fails (key, model) without consuming transientAttempts
    vi.useRealTimers();
    clearProviderCooldowns();
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url: RequestInfo | URL, init?: RequestInit) => {
      const apiKey = extractHeaderKey(init);
      const model = extractModelFromUrl(String(url));
      if (apiKey === 'AQ.key-one') {
        return makeGeminiErrResponse(401, 'API_KEY_INVALID');
      }
      if (model !== 'gemini-2.5-flash') {
        return makeGeminiErrResponse(400, 'INVALID_ARGUMENT');
      }
      return makeGeminiOkResponse({
        documentType: 'NID',
        banglaName: 'মোঃ টেস্ট নাম',
        englishName: 'MD TEST NAME',
        isEnglishNameGenerated: false,
        fatherNameBangla: 'মোঃ পিতার নাম',
        motherNameBangla: 'মোছাঃ মাতার নাম',
        dob: '10/06/1971',
        idNumber: '3751281308',
      });
    });

    const authAnd400 = await extractBdDocumentWithAi('AAAA', 'image/jpeg');
    expect(authAnd400.meta.keyIndexUsed).toBe(2);
    expect(authAnd400.meta.modelUsed).toBe('gemini-2.5-flash');
  });

  it('automatically fails over to lib/sarvam-ocr.ts when all Gemini keys hit 429 without offline error', async () => {
    process.env.GEMINI_API_KEYS = 'AQ.key-one,AQ.key-two';
    delete process.env.GEMINI_API_KEY;
    process.env.SARVAM_API_KEY = 'sk_test_sarvam_placeholder';

    fetchMock.mockImplementation(async () =>
      makeGeminiErrResponse(429, 'RESOURCE_EXHAUSTED: Quota exceeded')
    );

    mockExtractWithSarvamVision.mockResolvedValue({
      rawText: '{"banglaName":"মোঃ কামাল হোসেন"}',
      modelUsed: 'glm5.3-flash',
      latencyMs: 320,
      mode: 'vision-chat',
      extracted: {
        detectedScript: 'BANGLA_ONLY',
        rawIdDigitsOriginalScript: '২ ০ ১ ৪ ১ ৮ ১ ২ ৩ ২ ৩ ১ ৩ ২ ৬ ২ ১',
        rawDobOriginalScript: '২১/০৬/২০১৪',
        dobInWords: 'একুশ জুন দুই হাজার চৌদ্দ',
        boxedDigitsSpaced: '',
        documentType: 'BIRTH_CERT_OLD',
        unionName: '৫নং বেগমপুর ইউনিয়ন পরিষদ',
        banglaName: 'মোঃ কামাল হোসেন',
        englishName: 'MD KAMAL HOSSAIN',
        isEnglishNameGenerated: true,
        isBanglaNameGenerated: false,
        fatherNameBangla: 'মোঃ জামাল উদ্দীন',
        isFatherBanglaGenerated: false,
        fatherNameEnglish: '',
        isFatherEnglishGenerated: false,
        motherNameBangla: 'মোছাঃ ফাতেমা খাতুন',
        isMotherBanglaGenerated: false,
        motherNameEnglish: '',
        isMotherEnglishGenerated: false,
        dob: '21/06/2014',
        idNumber: '20141812323132621',
      },
    });

    const result = await extractBdDocumentWithAi('AAAA', 'image/jpeg', { provider: 'auto' });

    // 3 models x 2 keys = 6 Gemini attempts before Sarvam failover
    expect(fetchMock).toHaveBeenCalledTimes(6);
    expect(mockExtractWithSarvamVision).toHaveBeenCalledTimes(1);
    expect(result.meta.providerUsed).toBe('sarvam');
    expect(result.meta.modelUsed).toBe('glm5.3-flash');
    expect(result.meta.fallbackUsed).toBe(true);
    expect(result.meta.debugInfo?.providersTried).toEqual(['gemini', 'sarvam']);
    expect(result.meta.debugInfo?.keysTried).toEqual(['key#1', 'key#2']);
    expect(result.meta.debugInfo?.errors).toHaveLength(6);
    expect(result.data.banglaName).toBe('মোঃ কামাল হোসেন');
    expect(result.data.idNumber).toBe('20141812323132621');

    // provider: 'gemini' must NOT fail over to Sarvam
    clearProviderCooldowns();
    mockExtractWithSarvamVision.mockClear();
    await expect(
      extractBdDocumentWithAi('AAAA', 'image/jpeg', { provider: 'gemini' })
    ).rejects.toMatchObject({
      code: 'QUOTA_EXCEEDED',
      statusCode: 429,
    });
    expect(mockExtractWithSarvamVision).not.toHaveBeenCalled();
  });

  it('handles provider: "sarvam" missing key (500 MISSING_KEY) and never mentions offline OCR in errors', async () => {
    delete process.env.SARVAM_API_KEY;
    await expect(
      extractBdDocumentWithAi('AAAA', 'image/jpeg', { provider: 'sarvam' })
    ).rejects.toMatchObject({
      code: 'MISSING_KEY',
      statusCode: 500,
    });

    fetchMock.mockImplementation(async () => makeGeminiErrResponse(401, 'API_KEY_INVALID'));
    try {
      await extractBdDocumentWithAi('AAAA', 'image/jpeg');
      throw new Error('Expected rejection');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      expect(msg).not.toMatch(/অফলাইন|offline|tesseract/i);
    }
  });

  it('enforces CASCADE_DEADLINE_MS clamping and stops when remaining budget < 2500ms', async () => {
    expect(CASCADE_DEADLINE_MS).toBe(22_000);

    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);

    fetchMock.mockImplementationOnce(async () => {
      now += 20_000;
      return makeGeminiErrResponse(503, '503 Service Unavailable');
    });

    await expect(extractBdDocumentWithAi('AAAA', 'image/jpeg')).rejects.toMatchObject({
      code: 'UPSTREAM_BUSY',
      statusCode: 502,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('escalates low-confidence BIRTH_CERT_OLD to Sarvam docAi (preferDocAi: true) in auto mode', async () => {
    process.env.SARVAM_API_KEY = 'sk_test_sarvam_placeholder';

    // Gemini returns BIRTH_CERT_OLD with unclear ? and invalid 16-digit ID
    fetchMock.mockImplementationOnce(async () =>
      makeGeminiOkResponse({
        detectedScript: 'BANGLA_ONLY',
        documentType: 'BIRTH_CERT_OLD',
        unionName: '৫নং বেগমপুর ইউনিয়ন পরিষদ',
        banglaName: 'মোঃ টেস্ট নাম',
        englishName: 'MD TEST NAME',
        isEnglishNameGenerated: true,
        fatherNameBangla: 'মোঃ পিতা',
        motherNameBangla: 'মোছাঃ মাতা',
        dob: '21/06/2014',
        boxedDigitsSpaced: '২ ০ ১ ৪ ১ ৮ ১ ২ ৩ ২ ৩ ১ ৩ ? ৬ ২ ১',
        idNumber: '2014181232313621',
      })
    );

    mockExtractWithSarvamVision.mockResolvedValueOnce({
      rawText: 'SARVAM DOCAI TEXT',
      modelUsed: 'sarvam-vision-v1+sarvam-105b',
      latencyMs: 900,
      mode: 'hybrid',
      extracted: {
        detectedScript: 'BANGLA_ONLY',
        rawIdDigitsOriginalScript: '২ ০ ১ ৪ ১ ৮ ১ ২ ৩ ২ ৩ ১ ৩ ২ ৬ ২ ১',
        rawDobOriginalScript: '২১/০৬/২০১৪',
        dobInWords: 'একুশ জুন দুই হাজার চৌদ্দ',
        boxedDigitsSpaced: '২ ০ ১ ৪ ১ ৮ ১ ২ ৩ ২ ৩ ১ ৩ ২ ৬ ২ ১',
        documentType: 'BIRTH_CERT_OLD',
        unionName: '৫নং বেগমপুর ইউনিয়ন পরিষদ',
        banglaName: 'মোঃ টেস্ট নাম',
        englishName: 'MD TEST NAME',
        isEnglishNameGenerated: true,
        isBanglaNameGenerated: false,
        fatherNameBangla: 'মোঃ পিতা',
        isFatherBanglaGenerated: false,
        fatherNameEnglish: '',
        isFatherEnglishGenerated: false,
        motherNameBangla: 'মোছাঃ মাতা',
        isMotherBanglaGenerated: false,
        motherNameEnglish: '',
        isMotherEnglishGenerated: false,
        dob: '21/06/2014',
        idNumber: '20141812323132621',
      },
    });

    const escalated = await extractBdDocumentWithAi('AAAA', 'image/jpeg', { provider: 'auto' });
    expect(mockExtractWithSarvamVision).toHaveBeenCalledWith(
      'AAAA',
      'image/jpeg',
      expect.objectContaining({ preferDocAi: true, mode: 'accurate' })
    );
    expect(escalated.meta.providerUsed).toBe('sarvam');
    expect(escalated.meta.modelUsed).toBe('sarvam-vision-v1+sarvam-105b');
    expect(escalated.meta.fallbackUsed).toBe(true);
    expect(escalated.data.idNumber).toBe('20141812323132621');
    expect(escalated.data.warnings).toEqual([]);
  });
});
