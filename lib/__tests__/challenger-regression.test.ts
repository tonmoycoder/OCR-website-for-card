import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  BEGAMPUR_GEO_CODE,
  validateBirthRegNumber,
} from '../bd-brc-validator';
import {
  applyBegampurManualAssist,
  formatBatchTsv,
  loadBatchCards,
  runWithConcurrency,
  saveBatchCards,
  BATCH_STORAGE_KEY,
  type BatchCardItem,
} from '../batch-queue';
import {
  detect48DigitMismatch,
  extractYearFromWords,
} from '../bn-digit-guard';
import {
  apply48MismatchFix,
  normalizeExtractedData,
  reconcileBoxedIdNumber,
  UNCLEAR_BOXED_ID_WARNING,
  type ExtractedPersonData,
} from '../normalize-bd-doc';
import { redactSecrets } from '../api-keys';
import {
  AiProviderError,
  CASCADE_DEADLINE_MS,
  clearProviderCooldowns,
  extractBdDocumentWithAi,
  parseGeminiJsonSafe,
} from '../vision-engine';
import { POST } from '@/app/api/scan/route';

function makeBasePerson(
  overrides: Partial<ExtractedPersonData> = {}
): ExtractedPersonData {
  return {
    documentType: 'BIRTH_CERT_OLD',
    unionName: '৫নং বেগমপুর ইউনিয়ন পরিষদ',
    banglaName: 'মোঃ টেস্ট নাম',
    englishName: 'MD TEST NAME',
    isEnglishNameGenerated: false,
    fatherNameBangla: 'মোঃ পিতার নাম',
    fatherNameEnglish: '',
    isFatherEnglishGenerated: false,
    motherNameBangla: 'মোছাঃ মাতার নাম',
    motherNameEnglish: '',
    isMotherEnglishGenerated: false,
    dob: '29/02/2012',
    idNumber: '20121812323102785',
    warnings: [],
    ...overrides,
  };
}

function makeGeminiOkResponse(payloadObj: Record<string, unknown>) {
  return new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify(payloadObj) }] } }],
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
}

function makeGeminiErrResponse(status: number, message: string) {
  return new Response(
    JSON.stringify({ error: { code: status, message } }),
    { status, headers: { 'Content-Type': 'application/json' } }
  );
}

function extractModelFromUrl(url: string): string {
  const m = url.match(/\/models\/([^:]+):generateContent/);
  return m ? decodeURIComponent(m[1]) : '';
}

describe('Challenger Regression & Boundary Probes', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    clearProviderCooldowns();
    vi.stubGlobal('fetch', fetchMock);
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEYS;
    for (let i = 1; i <= 10; i += 1) {
      delete process.env[`GEMINI_API_KEY_${i}`];
    }
    delete process.env.SARVAM_API_KEY;
    delete process.env.GOOGLE_CLOUD_VISION_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.OCR_SPACE_API_KEY;
    delete process.env.APP_ACCESS_PIN;
    delete process.env.FALLBACK_API_BASE_URL;
    delete process.env.FALLBACK_API_KEY;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  // --- REGRESSION BUG 1: formatBatchTsv must sanitize \t, \r, \n inside cell values ---
  it('REGRESSION: formatBatchTsv sanitizes embedded tabs and newlines so TSV rows stay 1 line x 8 columns', () => {
    const cards: BatchCardItem[] = [
      {
        id: 'tsv-dirty-1',
        orderIndex: 0,
        includeParentEnglish: false,
        status: 'done',
        createdAt: '2026-12-11T00:00:00Z',
        data: makeBasePerson({
          banglaName: 'মোঃ\tটেস্ট\nনাম',
          englishName: 'MD\tTEST\r\nNAME',
          fatherNameBangla: 'পিতা\tনাম',
          motherNameBangla: 'মাতা\nনাম',
          dob: '01/01/2000',
          idNumber: '1234567890',
        }),
      },
    ];

    const tsv = formatBatchTsv(cards);
    const rows = tsv.split('\n');
    expect(rows).toHaveLength(1);
    expect(rows[0].split('\t')).toHaveLength(8);
  });

  // --- REGRESSION BUG 2: reconcileBoxedIdNumber must not erase partial idNumber when boxedDigitsSpaced is all ? ---
  it('REGRESSION: reconcileBoxedIdNumber preserves partial idNumber when boxedDigitsSpaced contains only ?', () => {
    const res = reconcileBoxedIdNumber('2015181232310278', '? ? ? ?', 'BIRTH_CERT_OLD');
    expect(res.warnings).toContain(UNCLEAR_BOXED_ID_WARNING);
    expect(res.idNumber).toBe('2015181232310278');
  });

  // --- REGRESSION BUG 3: runWithConcurrency must stop dispatching new items after a worker throws ---
  it('REGRESSION: runWithConcurrency stops dispatching remaining items after a worker rejects mid-batch', async () => {
    const started: number[] = [];
    const items = [0, 1, 2, 3, 4];

    await expect(
      runWithConcurrency(items, 2, async (item) => {
        started.push(item);
        if (item === 1) {
          await new Promise((r) => setTimeout(r, 10));
          throw new Error('Worker 1 failed');
        }
        await new Promise((r) => setTimeout(r, 40));
      })
    ).rejects.toThrow('Worker 1 failed');

    await new Promise((r) => setTimeout(r, 100));
    expect(started.length).toBeLessThanOrEqual(2);
  });

  // --- PASSING BOUNDARY PROBES ---
  it('reconciles boxedDigitsSpaced with partial ?, Bangla digits mixed with pipes/slashes, and respects skipBoxedReconcile', () => {
    const partialQuestion = reconcileBoxedIdNumber(
      '2015812323102785',
      '2 0 1 5 ? 8 1 2 3 2 3 1 0 2 7 8 5',
      'BIRTH_CERT_OLD'
    );
    expect(partialQuestion.idNumber).toBe('2015812323102785');
    expect(partialQuestion.warnings).toContain(UNCLEAR_BOXED_ID_WARNING);

    const mixedBanglaPipes = reconcileBoxedIdNumber(
      '2015181232310278', // 16 digits
      '২ ০ ১ ৫ | ১ ৮ / ১ ২ ৩ ২ ৩ / ১ ০ ২ ৭ ৮ ৫', // 17 digits
      'BIRTH_CERT_OLD'
    );
    expect(mixedBanglaPipes.idNumber).toBe('20151812323102785');
    expect(mixedBanglaPipes.warnings).toEqual([]);

    const skipped = normalizeExtractedData(
      {
        documentType: 'BIRTH_CERT_OLD',
        banglaName: 'মোঃ টেস্ট',
        dob: '29/02/2012',
        boxedDigitsSpaced: '2 0 1 5 ? 8 1 2 3 2 3 1 0 2 7 8 5',
        idNumber: '20121812323102785',
      },
      { padZero: true, includeParentEnglish: false, skipBoxedReconcile: true }
    );
    expect(skipped.idNumber).toBe('20121812323102785');
    expect(skipped.warnings).toEqual([]);
  });

  it('validates Begampur 1812323 & manual assist boundaries (13/16/18 digits, leap DOB, padZero=false, non-Begampur)', () => {
    const brcLeap = validateBirthRegNumber(
      '20121812323123456',
      '29/2/2012',
      'BIRTH_CERT_DIGITAL',
      'Begampur'
    );
    expect(brcLeap.expectedYear).toBe('2012');
    expect(brcLeap.yearOk).toBe(true);
    expect(brcLeap.isBegampurCode).toBe(true);
    expect(brcLeap.needsCheck).toBe(false);

    const nonBegampur = validateBirthRegNumber(
      '20122612626123456',
      '29/02/2012',
      'BIRTH_CERT_DIGITAL',
      'ধানমন্ডি'
    );
    expect(nonBegampur.isSeventeenDigit).toBe(true);
    expect(nonBegampur.isBegampurCode).toBe(false);
    expect(nonBegampur.needsCheck).toBe(false);
    expect(nonBegampur.warnings).toEqual([]);

    const assisted16 = applyBegampurManualAssist(
      makeBasePerson({ dob: '29/2/2012', idNumber: '2012181232312345' }),
      { padZero: false }
    );
    expect(assisted16.idNumber).toBe(`2012${BEGAMPUR_GEO_CODE}312345`);
    expect(assisted16.dob).toBe('29/2/2012');
    expect(assisted16.fatherNameEnglish).toBe('');

    const assisted18 = applyBegampurManualAssist(
      makeBasePerson({ dob: '29/02/2012', idNumber: '201218123230123456' }),
      { padZero: true }
    );
    expect(assisted18.idNumber).toBe(`2012${BEGAMPUR_GEO_CODE}123456`);
  });

  it('cascade handles 404 + 429 + 503 across mixed AQ./AIza keys, recovers truncated boxedDigitsSpaced, and clamps 22s deadline', async () => {
    const truncatedMidBox =
      '{"documentType":"BIRTH_CERT_OLD","banglaName":"মোঃ \\"টেস্ট\\"","dob":"23/01/2015","boxedDigitsSpaced":"2 0 1 5 ? 8 1 2';
    const parsedTrunc = parseGeminiJsonSafe(truncatedMidBox);
    expect(parsedTrunc.banglaName).toBe('মোঃ "টেস্ট"');
    expect(parsedTrunc.boxedDigitsSpaced).toBe('2 0 1 5 ? 8 1 2');

    process.env.GEMINI_API_KEYS = 'AQ.key-one,AIzaKey-two';
    const seenModels: string[] = [];

    fetchMock.mockImplementation(async (url: RequestInfo | URL) => {
      const model = extractModelFromUrl(String(url));
      seenModels.push(model);
      if (seenModels.length <= 3) {
        return makeGeminiErrResponse(404, `404 ${model}`);
      }
      if (seenModels.length === 4) {
        return makeGeminiErrResponse(429, 'RESOURCE_EXHAUSTED');
      }
      if (seenModels.length === 5) {
        return makeGeminiErrResponse(503, '503 Service Unavailable');
      }
      return makeGeminiOkResponse({
        documentType: 'BIRTH_CERT_OLD',
        unionName: '৫নং বেগমপুর ইউনিয়ন পরিষদ',
        banglaName: 'মোঃ টেস্ট নাম',
        englishName: 'MD TEST NAME',
        isEnglishNameGenerated: false,
        fatherNameBangla: 'মোঃ পিতার নাম',
        motherNameBangla: 'মোছাঃ মাতার নাম',
        dob: '29/02/2012',
        boxedDigitsSpaced: '২ ০ ১ ২ ১ ৮ ১ ২ ৩ ২ ৩ ১ ০ ২ ৭ ৮ ৫',
        idNumber: '2012181232310278',
      });
    });

    const result = await extractBdDocumentWithAi('AAAA', 'image/jpeg');
    expect(result.meta.keyIndexUsed).toBe(2);
    expect(result.meta.modelUsed).toBe('gemini-2.5-flash');
    expect(result.data.idNumber).toBe('20121812323102785');
    expect(seenModels).toEqual([
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash-lite',
      'gemini-3-flash-preview',
      'gemini-3-flash-preview',
      'gemini-2.5-flash',
      'gemini-2.5-flash',
    ]);

    // Deadline clamping check: use fake timers managing Date.now + AbortController timeout together
    clearProviderCooldowns();
    delete process.env.GEMINI_API_KEYS;
    process.env.GEMINI_API_KEY = 'AQ.deadline-test';
    fetchMock.mockReset();

    vi.useFakeTimers({ now: 1_000_000 });
    fetchMock
      .mockImplementationOnce(async () => {
        vi.advanceTimersByTime(18_000);
        return makeGeminiErrResponse(503, '503 Service Unavailable');
      })
      .mockImplementationOnce(
        async (_url: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const abortErr = new Error('The operation was aborted');
              abortErr.name = 'AbortError';
              reject(abortErr);
            });
          })
      );

    const promise = extractBdDocumentWithAi('AAAA', 'image/jpeg', { deepScan: false });
    const assertion = expect(promise).rejects.toMatchObject({
      code: 'UPSTREAM_BUSY',
      statusCode: 502,
    });
    await vi.advanceTimersByTimeAsync(4_001);
    await assertion;
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(CASCADE_DEADLINE_MS).toBe(22_000);
  });

  it('handles runWithConcurrency small/empty/zero queues and corrupted localStorage gracefully', async () => {
    const visited: number[] = [];
    await runWithConcurrency([42], 5, async (item) => {
      visited.push(item);
    });
    expect(visited).toEqual([42]);

    const visitedZero: number[] = [];
    await runWithConcurrency([1, 2], 0, async (item) => {
      visitedZero.push(item);
    });
    expect(visitedZero).toEqual([1, 2]);

    const originalWindow = globalThis.window;
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: {
        localStorage: {
          getItem: (k: string) => (k === BATCH_STORAGE_KEY ? '{corrupted' : null),
          setItem: () => {},
          removeItem: () => {},
        },
      },
    });
    try {
      expect(loadBatchCards()).toEqual([]);
      expect(() => saveBatchCards([])).not.toThrow();
    } finally {
      if (originalWindow === undefined) {
        // @ts-expect-error restoring undefined window
        delete globalThis.window;
      } else {
        Object.defineProperty(globalThis, 'window', {
          configurable: true,
          writable: true,
          value: originalWindow,
        });
      }
    }
  });

  // --- GATE 2 BOUNDARY PROBES (PASSING) ---
  it('parses all Bengali 1900..2099 years and spelling/ordinal variants in extractYearFromWords', () => {
    const bnOnes = ['', 'এক', 'দুই', 'তিন', 'চার', 'পাঁচ', 'ছয়', 'সাত', 'আট', 'নয়'];
    const bnSpecial: Record<number, string> = {
      0: '',
      10: 'দশ', 11: 'এগারো', 12: 'বারো', 13: 'তেরো', 14: 'চৌদ্দ', 15: 'পনেরো', 16: 'ষোলো', 17: 'সতেরো', 18: 'আঠারো', 19: 'উনিশ',
      20: 'বিশ', 21: 'একুশ', 22: 'বাইশ', 23: 'তেইশ', 24: 'চব্বিশ', 25: 'পঁচিশ', 26: 'ছাব্বিশ', 27: 'সাতাশ', 28: 'আটাশ', 29: 'উনত্রিশ',
      30: 'ত্রিশ', 31: 'একত্রিশ', 32: 'বত্রিশ', 33: 'তেত্রিশ', 34: 'চৌত্রিশ', 35: 'পঁয়ত্রিশ', 36: 'ছত্রিশ', 37: 'সাঁইত্রিশ', 38: 'আটত্রিশ', 39: 'উনচল্লিশ',
      40: 'চল্লিশ', 41: 'একচল্লিশ', 42: 'বিয়াল্লিশ', 43: 'তেতাল্লিশ', 44: 'চুয়াল্লিশ', 45: 'পঁয়তাল্লিশ', 46: 'ছেচল্লিশ', 47: 'সাতচল্লিশ', 48: 'আটচল্লিশ', 49: 'উনপঞ্চাশ',
      50: 'পঞ্চাশ', 51: 'একান্ন', 52: 'বায়ান্ন', 53: 'তিপ্পান্ন', 54: 'চুয়ান্ন', 55: 'পঞ্চান্ন', 56: 'ছাপ্পান্ন', 57: 'সাতান্ন', 58: 'আটান্ন', 59: 'উনষাট',
      60: 'ষাট', 61: 'একষট্টি', 62: 'বাষট্টি', 63: 'তেষট্টি', 64: 'চৌষট্টি', 65: 'পঁয়ষট্টি', 66: 'ছেষট্টি', 67: 'সাতষট্টি', 68: 'আটষট্টি', 69: 'উনসত্তর',
      70: 'সত্তর', 71: 'একাত্তর', 72: 'বাহাত্তর', 73: 'তিয়াত্তর', 74: 'চুয়াত্তর', 75: 'পঁচাত্তর', 76: 'ছিয়াত্তর', 77: 'সাতাত্তর', 78: 'আটাত্তর', 79: 'উনআশি',
      80: 'আশি', 81: 'একাশি', 82: 'বিরাশি', 83: 'তিরাশি', 84: 'চুরাশি', 85: 'পঁচাশি', 86: 'ছিয়াশি', 87: 'সাতাশি', 88: 'আটাশি', 89: 'উননব্বই',
      90: 'নব্বই', 91: 'একানব্বই', 92: 'বিরানব্বই', 93: 'তিরানব্বই', 94: 'চুরানব্বই', 95: 'পঁচানব্বই', 96: 'ছিয়ানব্বই', 97: 'সাতানব্বই', 98: 'আটানব্বই', 99: 'নিরানব্বই',
    };

    for (let y = 1900; y <= 1999; y += 1) {
      const rem = y - 1900;
      const word = rem < 10 ? bnOnes[rem] : bnSpecial[rem];
      const phrase = word ? `উনিশ শত ${word}` : 'উনিশ শত';
      expect(extractYearFromWords(phrase)).toBe(String(y));
    }

    for (let y = 2000; y <= 2099; y += 1) {
      const rem = y - 2000;
      const word = rem < 10 ? bnOnes[rem] : bnSpecial[rem];
      const phrase = word ? `দুই হাজার ${word}` : 'দুই হাজার';
      expect(extractYearFromWords(phrase)).toBe(String(y));
    }

    expect(extractYearFromWords('ঊনিশশো চউদ্দ')).toBe('1914');
    expect(extractYearFromWords('উনিশ শো আঠার')).toBe('1918');
    expect(extractYearFromWords('দুই হাজার নয়')).toBe('2009');
    expect(extractYearFromWords('দুই হাজার নয়')).toBe('2009');
    expect(extractYearFromWords('২১শে জুন দুই হাজার চৌদ্দ')).toBe('2014');
    expect(extractYearFromWords('two thousand four')).toBe('2004');
    expect(extractYearFromWords('nineteen eighty eight')).toBe('1988');
  });

  it('detect48DigitMismatch ignores NID (10/13/17) and 13-digit BRC prefixes, and apply48MismatchFix preserves repaired ID when boxedDigitsSpaced differs', () => {
    for (const nidId of ['1984123456', '1984123456789', '19841234567890123']) {
      const nidCheck = detect48DigitMismatch({
        dob: '10/06/1984',
        dobInWords: 'দশ জুন উনিশ শত আটাশি',
        idNumber: nidId,
        documentType: 'NID',
      });
      expect(nidCheck.hasMismatch).toBe(true);
      expect(nidCheck.field).toBe('dob');
      expect(nidCheck.brcPrefixYear).toBe('');
      expect(nidCheck.suggestedDob).toBe('10/06/1988');
      expect(nidCheck.suggestedIdNumber).toBeUndefined();
    }

    const brc13 = detect48DigitMismatch({
      dob: '10/06/1984',
      dobInWords: 'দশ জুন উনিশ শত আটাশি',
      idNumber: '1984181232301',
      documentType: 'BIRTH_CERT_OLD',
    });
    expect(brc13.field).toBe('dob');
    expect(brc13.brcPrefixYear).toBe('');
    expect(brc13.suggestedIdNumber).toBeUndefined();

    const fixed = apply48MismatchFix({
      ...makeBasePerson({
        documentType: 'BIRTH_CERT_DIGITAL',
        dob: '21/06/2014',
        dobInWords: 'একুশ জুন দুই হাজার চৌদ্দ',
        boxedDigitsSpaced: '2 0 1 8 1 8 1 2 3 2 3 1 3 2 6 2 1',
        idNumber: '20181812323132621',
      }),
    });
    expect(fixed.idNumber).toBe('20141812323132621');
    expect(fixed.boxedDigitsSpaced).toBeUndefined();
    expect(fixed.digit48Check?.hasMismatch).toBe(false);
  });

  it('handles concurrent Gemini 429 rotation across keys and scrubs active Gemini key from HTTP/fetch errors', async () => {
    process.env.GEMINI_API_KEYS = 'AQ.ConcurrentKeyOne123,AQ.ConcurrentKeyTwo456';

    fetchMock.mockImplementation(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string> | undefined;
      const key = headers?.['x-goog-api-key'];
      if (key === 'AQ.ConcurrentKeyOne123') {
        return makeGeminiErrResponse(429, `Quota exceeded for ${key}`);
      }
      return makeGeminiOkResponse({
        detectedScript: 'BANGLA_ONLY',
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

    const [r1, r2] = await Promise.all([
      extractBdDocumentWithAi('AAAA', 'image/jpeg'),
      extractBdDocumentWithAi('AAAA', 'image/jpeg'),
    ]);
    expect(r1.meta.keyIndexUsed).toBe(2);
    expect(r2.meta.keyIndexUsed).toBe(2);
    expect(JSON.stringify(r1.meta.debugInfo)).not.toContain('AQ.ConcurrentKeyOne123');

    clearProviderCooldowns();
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string> | undefined;
      const key = headers?.['x-goog-api-key'];
      throw new Error(`Socket failed with key ${key}`);
    });

    await expect(
      extractBdDocumentWithAi('AAAA', 'image/jpeg', { provider: 'gemini' })
    ).rejects.toSatisfy((err: AiProviderError) => {
      const serialized = `${err.debug} ${JSON.stringify(err.debugInfo)}`;
      expect(serialized).not.toContain('AQ.ConcurrentKeyOne123');
      expect(serialized).not.toContain('AQ.ConcurrentKeyTwo456');
      return true;
    });
  });

  // --- GATE 2 REPRODUCIBLE BUG REGRESSION TESTS ---

  // BUG A: extractYearFromWords must not mistake English cardinal day "twenty one".."twenty nine" for year 2001..2009
  it('REGRESSION BUG A: extractYearFromWords parses year instead of cardinal day in English dobInWords and glued হাজার+শো', () => {
    expect(extractYearFromWords('Twenty One June Two Thousand Fourteen')).toBe('2014');
    expect(extractYearFromWords('Twenty Four May Nineteen Ninety Five')).toBe('1995');
    expect(extractYearFromWords('এক হাজার নয়শো একাত্তর')).toBe('1971');
  });

  // BUG B: Secret redaction must scrub all configured API keys from Cloud Vision / fallback errors & ScanDebugInfo
  it('REGRESSION BUG B: scrubs GOOGLE_CLOUD_VISION_API_KEY and fallback keys before AiProviderError.debug / ScanDebugInfo / /api/scan', async () => {
    process.env.GEMINI_API_KEYS = 'AQ.PrimarySecretKey111,AQ.BackupSecretKey222';
    process.env.GOOGLE_CLOUD_VISION_API_KEY = 'AIzaCloudVisionSecretXYZ987';
    process.env.OPENROUTER_API_KEY = 'sk-or-v1-supersecret999';

    fetchMock.mockImplementation(async (url: RequestInfo | URL) => {
      const s = String(url);
      if (s.includes('vision.googleapis.com')) {
        throw new Error(`fetch failed: ${s}`);
      }
      if (s.includes('openrouter.ai')) {
        throw new Error(`OpenRouter auth failed for Bearer sk-or-v1-supersecret999`);
      }
      return makeGeminiErrResponse(429, 'RESOURCE_EXHAUSTED for AQ.BackupSecretKey222');
    });

    const req = new NextRequest('http://localhost:3000/api/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: 'A'.repeat(20),
        mimeType: 'image/jpeg',
        provider: 'auto',
      }),
    });

    const res = await POST(req);
    const bodyText = await res.text();
    expect(bodyText).not.toContain('AIzaCloudVisionSecretXYZ987');
    expect(bodyText).not.toContain('sk-or-v1-supersecret999');
    expect(bodyText).not.toContain('AQ.BackupSecretKey222');
    expect(bodyText).not.toContain('AQ.PrimarySecretKey111');
  });

  // BUG C: normalizeExtractedData with skipBoxedReconcile=true must not overwrite user-cleared idNumber from rawIdDigitsOriginalScript
  it('REGRESSION BUG C: normalizeExtractedData with skipBoxedReconcile=true preserves empty idNumber on manual clear', () => {
    const cleared = normalizeExtractedData(
      {
        documentType: 'BIRTH_CERT_OLD',
        banglaName: 'মোঃ টেস্ট',
        dob: '21/06/2014',
        rawIdDigitsOriginalScript: '২ ০ ১ ৪ ১ ৮ ১ ২ ৩ ২ ৩ ১ ৩ ২ ৬ ২ ১',
        idNumber: '',
        boxedDigitsSpaced: undefined,
      },
      { padZero: true, includeParentEnglish: false, skipBoxedReconcile: true }
    );
    expect(cleared.idNumber).toBe('');
  });

  // BUG D: POST /api/scan multipart/form-data must reject 0-byte empty File with 400 BAD_REQUEST
  it('REGRESSION BUG D: POST /api/scan rejects 0-byte multipart File with 400 BAD_REQUEST', async () => {
    const form = new FormData();
    form.append('image', new File([], 'empty.jpg', { type: 'image/jpeg' }));
    const req = new NextRequest('http://localhost:3000/api/scan', {
      method: 'POST',
      body: form,
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.code).toBe('BAD_REQUEST');
  });

  it('POST-FIX CHECK: redactSecrets scrubs URL-encoded keys and extra English dobInWords cardinal day cases pass', () => {
    const specialKey = 'AIza+Test/Key=Secret123';
    const encoded = encodeURIComponent(specialKey);
    const scrubbed = redactSecrets(
      `GET https://vision.googleapis.com/v1/images:annotate?key=${encoded}&alt=json`,
      specialKey
    );
    expect(scrubbed).not.toContain(specialKey);
    expect(scrubbed).not.toContain(encoded);
    expect(scrubbed).toContain('[REDACTED]');

    expect(extractYearFromWords('Twenty Nine February Two Thousand Four')).toBe('2004');
    expect(extractYearFromWords('Twenty Two October Twenty Fourteen')).toBe('2014');
    expect(extractYearFromWords('Twenty First of June Two Thousand')).toBe('2000');
    expect(extractYearFromWords('Twenty Eight May Two Thousand Eight')).toBe('2008');
  });
});
