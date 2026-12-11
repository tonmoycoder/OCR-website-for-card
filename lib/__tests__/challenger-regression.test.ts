import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
  normalizeExtractedData,
  reconcileBoxedIdNumber,
  UNCLEAR_BOXED_ID_WARNING,
  type ExtractedPersonData,
} from '../normalize-bd-doc';
import {
  CASCADE_DEADLINE_MS,
  clearProviderCooldowns,
  extractBdDocumentWithAi,
  parseGeminiJsonSafe,
} from '../vision-engine';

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

describe('Challenger Regression & Boundary Probes', () => {
  beforeEach(() => {
    mockGenerateContent.mockReset();
    clearProviderCooldowns();
    delete process.env.GEMINI_API_KEY;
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

    mockGenerateContent.mockImplementation(async ({ model }: { model: string }) => {
      seenModels.push(model);
      if (seenModels.length <= 3) {
        throw Object.assign(new Error(`404 ${model}`), { status: 404 });
      }
      if (seenModels.length === 4) {
        throw Object.assign(new Error('RESOURCE_EXHAUSTED'), { status: 429 });
      }
      if (seenModels.length === 5) {
        throw Object.assign(new Error('503 Service Unavailable'), { status: 503 });
      }
      return {
        text: JSON.stringify({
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
        }),
      };
    });

    const result = await extractBdDocumentWithAi('AAAA', 'image/jpeg');
    expect(result.meta.keyIndexUsed).toBe(2);
    expect(result.meta.modelUsed).toBe('gemini-3-flash-preview');
    expect(result.data.idNumber).toBe('20121812323102785');
    expect(seenModels).toEqual([
      'gemini-3-flash-preview',
      'gemini-2.5-flash',
      'gemini-2.5-flash-lite',
      'gemini-3.5-flash-lite',
      'gemini-4-hydrogen',
      'gemini-3-flash-preview',
    ]);

    // Deadline clamping check: use fake timers managing Date.now + setTimeout together
    clearProviderCooldowns();
    delete process.env.GEMINI_API_KEYS;
    process.env.GEMINI_API_KEY = 'AQ.deadline-test';
    mockGenerateContent.mockReset();

    vi.useFakeTimers({ now: 1_000_000 });
    mockGenerateContent
      .mockImplementationOnce(async () => {
        vi.advanceTimersByTime(18_000);
        throw Object.assign(new Error('503 Service Unavailable'), { status: 503 });
      })
      .mockImplementationOnce(async () => new Promise(() => {}));

    const promise = extractBdDocumentWithAi('AAAA', 'image/jpeg', { deepScan: false });
    const assertion = expect(promise).rejects.toMatchObject({
      code: 'UPSTREAM_BUSY',
      statusCode: 502,
    });
    await vi.advanceTimersByTimeAsync(4_001);
    await assertion;
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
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
});
