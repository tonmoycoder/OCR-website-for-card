import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BEGAMPUR_GEO_CODE } from '../bd-brc-validator';
import {
  appendHistoryItem,
  applyBegampurManualAssist,
  BATCH_STORAGE_KEY,
  clearBatchStorage,
  formatBatchTsv,
  HISTORY_STORAGE_KEY,
  loadBatchCards,
  MAX_HISTORY_ITEMS,
  runWithConcurrency,
  saveBatchCards,
  toBanglaDigits,
  type BatchCardItem,
} from '../batch-queue';
import type { ExtractedPersonData } from '../normalize-bd-doc';

function makeSamplePerson(overrides: Partial<ExtractedPersonData> = {}): ExtractedPersonData {
  return {
    documentType: 'BIRTH_CERT_OLD',
    unionName: '৫নং বেগমপুর ইউনিয়ন পরিষদ',
    banglaName: 'মোঃ শিমুল হোসেন',
    englishName: 'MD SHIMUL HOSSEN',
    isEnglishNameGenerated: true,
    fatherNameBangla: 'মোঃ মিজানুর রহমান',
    fatherNameEnglish: '',
    isFatherEnglishGenerated: false,
    motherNameBangla: 'মোছাঃ রুনা খাতুন',
    motherNameEnglish: '',
    isMotherEnglishGenerated: false,
    dob: '21/06/2007',
    idNumber: '20071812323082617',
    warnings: [],
    ...overrides,
  };
}

function createMemoryStorage(options?: {
  onSetItem?: (key: string, value: string, store: Map<string, string>) => void;
}) {
  const store = new Map<string, string>();
  return {
    store,
    storage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (options?.onSetItem) {
          options.onSetItem(key, value, store);
          return;
        }
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
      clear: () => {
        store.clear();
      },
      key: (index: number) => Array.from(store.keys())[index] ?? null,
      get length() {
        return store.size;
      },
    },
  };
}

describe('lib/batch-queue.ts concurrency, formatting, and Begampur manual assist', () => {
  it('runWithConcurrency strictly caps concurrent workers at <= 2', async () => {
    const items = [10, 20, 30, 40, 50];
    let inFlight = 0;
    let maxInFlight = 0;
    const seen: Array<{ item: number; index: number }> = [];

    await runWithConcurrency(items, 2, async (item, index) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 15));
      seen.push({ item, index });
      inFlight -= 1;
    });

    expect(maxInFlight).toBe(2);
    expect(seen).toHaveLength(5);
    expect(seen.map((s) => s.item).sort((a, b) => a - b)).toEqual(items);

    // Empty queue resolves cleanly
    await expect(runWithConcurrency([], 2, async () => {})).resolves.toBeUndefined();
  });

  it('converts English digits to Bangla digits via toBanglaDigits', () => {
    expect(toBanglaDigits(1)).toBe('১');
    expect(toBanglaDigits(2)).toBe('২');
    expect(toBanglaDigits('1234567890')).toBe('১২৩৪৫৬৭৮৯০');
    expect(toBanglaDigits('সদস্য #4')).toBe('সদস্য #৪');
  });

  it('applyBegampurManualAssist rebuilds YYYY+1812323+serial, preserves 6-field vs 8-field, and respects skipBoxedReconcile', () => {
    // 6-field card (no parent English): stays 6-field and ignores boxedDigitsSpaced
    const sixFieldInput = makeSamplePerson({
      dob: '21/06/2007',
      boxedDigitsSpaced: '2 0 0 9 2 6 1 2 6 2 6 0 8 2 6 1 ?',
      idNumber: '20092612626082617',
      fatherNameEnglish: '',
      motherNameEnglish: '',
    });

    const assisted6 = applyBegampurManualAssist(sixFieldInput);
    expect(assisted6.idNumber).toBe(`2007${BEGAMPUR_GEO_CODE}082617`);
    expect(assisted6.boxedDigitsSpaced).toBeUndefined();
    expect(assisted6.brcSegments?.isSeventeenDigit).toBe(true);
    expect(assisted6.brcSegments?.yearOk).toBe(true);
    expect(assisted6.brcSegments?.isBegampurCode).toBe(true);
    expect(assisted6.brcSegments?.needsCheck).toBe(false);
    expect(assisted6.fatherNameEnglish).toBe('');
    expect(assisted6.motherNameEnglish).toBe('');
    expect(assisted6.warnings).toEqual([]);

    // 8-field card preserves/enforces ALL CAPS parent English
    const eightFieldInput = makeSamplePerson({
      dob: '21/06/2007',
      idNumber: '20092612626082617',
      fatherNameEnglish: 'md mizanur rahman',
      isFatherEnglishGenerated: false,
      motherNameEnglish: 'mst runa khatun',
      isMotherEnglishGenerated: false,
    });
    const assisted8 = applyBegampurManualAssist(eightFieldInput);
    expect(assisted8.idNumber).toBe(`2007${BEGAMPUR_GEO_CODE}082617`);
    expect(assisted8.fatherNameEnglish).toBe('MD MIZANUR RAHMAN');
    expect(assisted8.motherNameEnglish).toBe('MST RUNA KHATUN');

    // Guard: 13-digit BRC, <6 digits, or invalid year returns data unchanged
    const old13 = makeSamplePerson({ dob: '21/06/2007', idNumber: '2007181232301' });
    expect(applyBegampurManualAssist(old13)).toBe(old13);

    const tooShort = makeSamplePerson({ dob: '21/06/2007', idNumber: '12345' });
    expect(applyBegampurManualAssist(tooShort)).toBe(tooShort);

    const badYear = makeSamplePerson({ dob: 'invalid', idNumber: '17001812323082617' });
    expect(applyBegampurManualAssist(badYear)).toBe(badYear);
  });

  it('formatBatchTsv outputs done cards in orderIndex order with 8 tab-separated columns', () => {
    const cards: BatchCardItem[] = [
      {
        id: 'c2',
        orderIndex: 1,
        includeParentEnglish: false,
        status: 'done',
        createdAt: '2026-12-11T00:00:00Z',
        data: makeSamplePerson({
          banglaName: 'দ্বিতীয় সদস্য',
          englishName: 'SECOND MEMBER',
          dob: '02/08/2024',
          idNumber: '20241812323135866',
        }),
      },
      {
        id: 'c3-err',
        orderIndex: 2,
        includeParentEnglish: false,
        status: 'error',
        createdAt: '2026-12-11T00:00:00Z',
        error: { code: 'UPSTREAM_BUSY', message: 'error', debug: 'debug' },
      },
      {
        id: 'c1',
        orderIndex: 0,
        includeParentEnglish: true,
        status: 'done',
        createdAt: '2026-12-11T00:00:00Z',
        data: makeSamplePerson({
          banglaName: 'প্রথম সদস্য',
          englishName: 'FIRST MEMBER',
          fatherNameBangla: 'পিতা এক',
          fatherNameEnglish: 'FATHER ONE',
          motherNameBangla: 'মাতা এক',
          motherNameEnglish: 'MOTHER ONE',
          dob: '03/06/1972',
          idNumber: '2401357740',
        }),
      },
    ];

    const tsv = formatBatchTsv(cards);
    const lines = tsv.split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(
      'প্রথম সদস্য\tFIRST MEMBER\tপিতা এক\tFATHER ONE\tমাতা এক\tMOTHER ONE\t03/06/1972\t2401357740'
    );
    expect(lines[1]).toBe(
      'দ্বিতীয় সদস্য\tSECOND MEMBER\tমোঃ মিজানুর রহমান\t\tমোছাঃ রুনা খাতুন\t\t02/08/2024\t20241812323135866'
    );
  });
});

describe('lib/batch-queue.ts localStorage persistence, QuotaExceededError fallback, and atomic history', () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    const mem = createMemoryStorage();
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: {
        localStorage: mem.storage,
        dispatchEvent: vi.fn(),
      },
    });
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      // @ts-expect-error restoring undefined window in node vitest environment
      delete globalThis.window;
    } else {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        writable: true,
        value: originalWindow,
      });
    }
  });

  it('saveBatchCards strips thumbnails progressively on QuotaExceededError and loadBatchCards rehydrates with skipBoxedReconcile', () => {
    const mem = createMemoryStorage({
      onSetItem: (key, value, store) => {
        if (key === BATCH_STORAGE_KEY && value.includes('thumb-oldest')) {
          const err = new Error('QuotaExceededError');
          err.name = 'QuotaExceededError';
          throw err;
        }
        store.set(key, value);
      },
    });
    (globalThis.window as unknown as { localStorage: Storage }).localStorage = mem.storage;

    const cards: BatchCardItem[] = [
      {
        id: 'queued-skip',
        orderIndex: 0,
        includeParentEnglish: false,
        status: 'queued',
        rawFileUrl: 'blob:http://localhost/raw',
        previewUrl: 'blob:http://localhost/preview',
        createdAt: '2026-12-11T00:00:00Z',
      },
      {
        id: 'card-oldest',
        orderIndex: 1,
        includeParentEnglish: false,
        status: 'done',
        previewUrl: 'blob:http://localhost/should-not-persist',
        thumbnailDataUrl: 'data:image/jpeg;base64,thumb-oldest',
        data: makeSamplePerson({
          idNumber: '20071812323082617',
          boxedDigitsSpaced: '2 0 0 9 2 6 1 2 6 2 6 0 8 2 6 1 7',
        }),
        createdAt: '2026-12-11T00:00:00Z',
      },
      {
        id: 'card-newest',
        orderIndex: 2,
        includeParentEnglish: false,
        status: 'done',
        thumbnailDataUrl: 'data:image/jpeg;base64,thumb-newest',
        data: makeSamplePerson({
          banglaName: 'নতুন কার্ড',
          idNumber: '20081812323103800',
          dob: '23/01/2008',
        }),
        createdAt: '2026-12-11T00:01:00Z',
      },
    ];

    saveBatchCards(cards);
    const loaded = loadBatchCards(false);
    expect(loaded).toHaveLength(2);
    // Oldest card had its thumbnail stripped to fit quota, newest kept its thumbnail
    expect(loaded[0].id).toBe('card-oldest');
    expect(loaded[0].thumbnailDataUrl).toBeUndefined();
    expect(loaded[0].previewUrl).toBeUndefined();
    // Rehydration uses skipBoxedReconcile: true so edited idNumber is NOT overwritten by boxedDigitsSpaced
    expect(loaded[0].data?.idNumber).toBe('20071812323082617');
    expect(loaded[0].data?.dob).toBe('21/6/2007');

    expect(loaded[1].id).toBe('card-newest');
    expect(loaded[1].thumbnailDataUrl).toBe('data:image/jpeg;base64,thumb-newest');
    expect(loaded[1].previewUrl).toBe('data:image/jpeg;base64,thumb-newest');

    clearBatchStorage();
    expect(loadBatchCards()).toEqual([]);
  });

  it('appendHistoryItem reads fresh localStorage atomically, deduplicates, and caps at MAX_HISTORY_ITEMS', () => {
    const existing = Array.from({ length: MAX_HISTORY_ITEMS }, (_, idx) => ({
      id: `h-${idx}`,
      scannedAt: '2026-12-11T00:00:00Z',
      data: makeSamplePerson({ banglaName: `সদস্য ${idx}` }),
    }));
    window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(existing));

    // Concurrent-style sequential commits read fresh storage each time
    const next1 = appendHistoryItem({
      id: 'h-new-1',
      scannedAt: '2026-12-11T00:05:00Z',
      data: makeSamplePerson({ banglaName: 'সদস্য নতুন ১' }),
    });
    const next2 = appendHistoryItem({
      id: 'h-new-2',
      scannedAt: '2026-12-11T00:06:00Z',
      data: makeSamplePerson({ banglaName: 'সদস্য নতুন ২' }),
    });

    expect(next1).toHaveLength(MAX_HISTORY_ITEMS);
    expect(next2).toHaveLength(MAX_HISTORY_ITEMS);
    expect(next2[0].id).toBe('h-new-2');
    expect(next2[1].id).toBe('h-new-1');

    // Re-appending existing id moves it to top without duplicate
    const deduped = appendHistoryItem({
      id: 'h-new-1',
      scannedAt: '2026-12-11T00:07:00Z',
      data: makeSamplePerson({ banglaName: 'সদস্য নতুন ১ আপডেট' }),
    });
    expect(deduped.filter((x) => x.id === 'h-new-1')).toHaveLength(1);
    expect(deduped[0].id).toBe('h-new-1');
  });
});
