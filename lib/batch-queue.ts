import { BEGAMPUR_GEO_CODE, formatEnglishUpper } from './bd-brc-validator';
import type { CropAreaPixels, ProcessedImageResult } from './compress-image';
import {
  normalizeExtractedData,
  toEnglishDigits,
  type ExtractedPersonData,
} from './normalize-bd-doc';
import type { ScanDebugInfo, ScanProviderPreference } from './vision-engine';

export type BatchCardStatus =
  | 'queued'
  | 'compressing'
  | 'scanning'
  | 'done'
  | 'error';

export interface ScanMeta {
  elapsedMs: number;
  providerUsed?:
    | 'gemini'
    | 'sarvam'
    | 'cloud-vision'
    | 'openrouter'
    | 'ocr-space'
    | 'fallback';
  modelUsed?: string;
  keyIndexUsed?: number;
  deepScan?: boolean;
  includeParentEnglish?: boolean;
  fallbackUsed?: boolean;
  debugInfo?: ScanDebugInfo;
}

export interface ScanErrorState {
  code: string;
  status?: number;
  httpStatus?: number;
  message: string;
  debug: string;
  debugInfo?: ScanDebugInfo;
}

export interface BatchCardItem {
  id: string;
  orderIndex: number;
  fileName?: string;
  rawFileUrl?: string; // In-memory only (not persisted across reloads)
  previewUrl?: string; // Active session blob URL or persisted thumbnail data URL
  thumbnailDataUrl?: string; // <=160px JPEG data URL (~5KB) safe for localStorage
  processedResult?: ProcessedImageResult; // Cached from staging CropModal to skip re-compression
  sizeKb?: number;
  width?: number;
  height?: number;
  rotation?: number;
  cropArea?: CropAreaPixels | null;
  includeParentEnglish: boolean; // Default: false
  provider?: ScanProviderPreference; // Default: 'auto'
  status: BatchCardStatus;
  data?: ExtractedPersonData;
  meta?: ScanMeta;
  error?: ScanErrorState;
  createdAt: string;
}

export interface ScanHistoryItem {
  id: string;
  scannedAt: string;
  data: ExtractedPersonData;
}

export const BATCH_STORAGE_KEY = 'bd-docscan-batch-v4';
export const HISTORY_STORAGE_KEY = 'bd-docscan-history-v1';
export const MAX_HISTORY_ITEMS = 15;
export const STORAGE_EVENT = 'bd-docscan-storage-change';

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'] as const;

export function toBanglaDigits(input: number | string): string {
  return String(input).replace(/[0-9]/g, (d) => BN_DIGITS[Number(d)] ?? d);
}

/**
 * Executes async worker over items with at most `concurrency` in-flight workers
 * coordinated by an atomic shared index cursor.
 */
export async function runWithConcurrency<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>
): Promise<void> {
  if (items.length === 0) return;
  const limit = Math.max(1, Math.min(Math.floor(concurrency) || 1, items.length));
  let nextIndex = 0;
  let aborted = false;

  async function runWorker() {
    while (true) {
      if (aborted) break;
      const current = nextIndex;
      nextIndex += 1;
      if (current >= items.length) {
        return;
      }
      try {
        await worker(items[current], current);
      } catch (err) {
        aborted = true;
        throw err;
      }
    }
  }

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
}

/**
 * 1-tap manual Begampur BRC assist: ONLY invoked when the user explicitly clicks
 * "সাল + ১৮১২৩২৩ বসিয়ে মিলান". Never mutates digits automatically.
 */
export function applyBegampurManualAssist(
  data: ExtractedPersonData,
  options?: { padZero?: boolean; includeParentEnglish?: boolean }
): ExtractedPersonData {
  const digits = toEnglishDigits(data.idNumber ?? '').replace(/[^0-9]/g, '');
  if (digits.length < 6 || digits.length === 13) {
    return data;
  }

  const serial = digits.slice(-6);
  if (!/^\d{6}$/.test(serial)) {
    return data;
  }

  const dobYearMatch = /^\d{1,2}\/\d{1,2}\/(\d{4})$/.exec(
    toEnglishDigits(data.dob ?? '').trim()
  );
  let year = dobYearMatch?.[1] ?? '';

  if (!year) {
    const candidateYear = digits.slice(0, 4);
    const currentYear = new Date().getFullYear();
    const numericYear = Number(candidateYear);
    if (
      /^\d{4}$/.test(candidateYear) &&
      numericYear >= 1900 &&
      numericYear <= currentYear
    ) {
      year = candidateYear;
    }
  }

  if (!/^\d{4}$/.test(year)) {
    return data;
  }

  const assistedId = `${year}${BEGAMPUR_GEO_CODE}${serial}`;
  const includeParentEnglish =
    options?.includeParentEnglish ??
    Boolean(data.fatherNameEnglish || data.motherNameEnglish);

  const normalized = normalizeExtractedData(
    {
      ...data,
      idNumber: assistedId,
      boxedDigitsSpaced: undefined,
    },
    {
      padZero: options?.padZero ?? true,
      includeParentEnglish,
      skipBoxedReconcile: true,
    }
  );

  // Ensure English names stay strictly ALL CAPS if present
  return {
    ...normalized,
    englishName: normalized.englishName
      ? formatEnglishUpper(normalized.englishName)
      : '',
    fatherNameEnglish: includeParentEnglish && normalized.fatherNameEnglish
      ? formatEnglishUpper(normalized.fatherNameEnglish)
      : '',
    motherNameEnglish: includeParentEnglish && normalized.motherNameEnglish
      ? formatEnglishUpper(normalized.motherNameEnglish)
      : '',
  };
}

export function sanitizeTsvCell(value: string | undefined | null): string {
  return (value ?? '').replace(/[\t\r\n]+/g, ' ').trim();
}

/**
 * Formats all 'done' cards in serial order into Excel/Google Sheets TSV rows.
 */
export function formatBatchTsv(cards: readonly BatchCardItem[]): string {
  return [...cards]
    .filter(
      (card): card is BatchCardItem & { data: ExtractedPersonData } =>
        card.status === 'done' && Boolean(card.data)
    )
    .sort((a, b) => a.orderIndex - b.orderIndex)
    .map(({ data }) =>
      [
        data.banglaName,
        data.englishName,
        data.fatherNameBangla,
        data.fatherNameEnglish,
        data.motherNameBangla,
        data.motherNameEnglish,
        data.dob,
        data.idNumber,
      ]
        .map(sanitizeTsvCell)
        .join('\t')
    )
    .join('\n');
}

const THUMB_MAX_DIM = 160;
const THUMB_JPEG_QUALITY = 0.6;

/**
 * Generates a lightweight <=160px JPEG data URL (~4-8 KB) suitable for localStorage persistence.
 */
export async function createThumbnailDataUrl(
  source: Blob | HTMLCanvasElement
): Promise<string> {
  if (typeof document === 'undefined') return '';

  const drawFromCanvas = (
    srcCanvas: CanvasImageSource,
    srcW: number,
    srcH: number
  ): string => {
    if (!srcW || !srcH) return '';
    const scale = Math.min(1, THUMB_MAX_DIM / Math.max(srcW, srcH));
    const width = Math.max(1, Math.round(srcW * scale));
    const height = Math.max(1, Math.round(srcH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(srcCanvas, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', THUMB_JPEG_QUALITY);
  };

  if (typeof HTMLCanvasElement !== 'undefined' && source instanceof HTMLCanvasElement) {
    return drawFromCanvas(source, source.width, source.height);
  }

  if (typeof Blob !== 'undefined' && source instanceof Blob) {
    if (typeof createImageBitmap === 'function') {
      try {
        const bitmap = await createImageBitmap(source, {
          imageOrientation: 'from-image',
        });
        try {
          return drawFromCanvas(bitmap, bitmap.width, bitmap.height);
        } finally {
          bitmap.close();
        }
      } catch {
        // Fallback to HTMLImageElement
      }
    }

    const url = URL.createObjectURL(source);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Thumbnail load failed'));
        el.src = url;
      });
      return drawFromCanvas(img, img.naturalWidth, img.naturalHeight);
    } catch {
      return '';
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  return '';
}

interface PersistedBatchCard {
  id: string;
  orderIndex: number;
  fileName?: string;
  thumbnailDataUrl?: string;
  sizeKb?: number;
  width?: number;
  height?: number;
  rotation?: number;
  cropArea?: CropAreaPixels | null;
  includeParentEnglish: boolean;
  provider?: ScanProviderPreference;
  status: 'done' | 'error';
  data?: ExtractedPersonData;
  meta?: ScanMeta;
  error?: ScanErrorState;
  createdAt: string;
}

function sanitizeThumbnailDataUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  if (value.startsWith('blob:')) return undefined;
  return value.startsWith('data:image/') ? value : undefined;
}

function toPersistedRecord(
  card: BatchCardItem,
  includeThumbnail = true
): PersistedBatchCard | null {
  if (card.status !== 'done' && card.status !== 'error') {
    return null;
  }
  const safeThumb = includeThumbnail
    ? sanitizeThumbnailDataUrl(card.thumbnailDataUrl)
    : undefined;
  return {
    id: card.id,
    orderIndex: card.orderIndex,
    ...(card.fileName ? { fileName: card.fileName } : {}),
    ...(safeThumb ? { thumbnailDataUrl: safeThumb } : {}),
    ...(typeof card.sizeKb === 'number' ? { sizeKb: card.sizeKb } : {}),
    ...(typeof card.width === 'number' ? { width: card.width } : {}),
    ...(typeof card.height === 'number' ? { height: card.height } : {}),
    ...(typeof card.rotation === 'number' ? { rotation: card.rotation } : {}),
    ...(card.cropArea !== undefined ? { cropArea: card.cropArea } : {}),
    includeParentEnglish: Boolean(card.includeParentEnglish),
    ...(card.provider ? { provider: card.provider } : {}),
    status: card.status,
    ...(card.data ? { data: card.data } : {}),
    ...(card.meta ? { meta: card.meta } : {}),
    ...(card.error ? { error: card.error } : {}),
    createdAt: card.createdAt,
  };
}

export function saveBatchCards(cards: readonly BatchCardItem[]): void {
  if (typeof window === 'undefined') return;
  const records = cards
    .map((c) => toPersistedRecord(c, true))
    .filter((r): r is PersistedBatchCard => r !== null);

  if (records.length === 0) {
    try {
      window.localStorage.removeItem(BATCH_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    return;
  }

  try {
    window.localStorage.setItem(BATCH_STORAGE_KEY, JSON.stringify(records));
  } catch {
    // QuotaExceededError fallback: progressively strip thumbnailDataUrl from oldest first
    const trimmed = records.map((r) => ({ ...r }));
    for (let i = 0; i < trimmed.length; i += 1) {
      if (!trimmed[i].thumbnailDataUrl) continue;
      delete trimmed[i].thumbnailDataUrl;
      try {
        window.localStorage.setItem(BATCH_STORAGE_KEY, JSON.stringify(trimmed));
        return;
      } catch {
        // Continue stripping next thumbnail
      }
    }
    // Final attempt without any thumbnails
    const textOnly = trimmed.map((r) => {
      const copy = { ...r };
      delete copy.thumbnailDataUrl;
      return copy;
    });
    try {
      window.localStorage.setItem(BATCH_STORAGE_KEY, JSON.stringify(textOnly));
    } catch {
      // Give up silently if storage is completely disabled/full
    }
  }
}

export function loadBatchCards(padZero = true): BatchCardItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(BATCH_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PersistedBatchCard[];
    if (!Array.isArray(parsed)) return [];

    return parsed
      .filter(
        (item) =>
          item &&
          typeof item.id === 'string' &&
          (item.status === 'done' || item.status === 'error')
      )
      .map((item, idx) => {
        const safeThumb = sanitizeThumbnailDataUrl(item.thumbnailDataUrl);
        const includeParentEnglish = Boolean(
          item.includeParentEnglish ||
            item.data?.fatherNameEnglish ||
            item.data?.motherNameEnglish
        );
        const normalizedData = item.data
          ? normalizeExtractedData(item.data, {
              padZero,
              includeParentEnglish,
              skipBoxedReconcile: true,
            })
          : undefined;

        return {
          id: item.id,
          orderIndex:
            typeof item.orderIndex === 'number' ? item.orderIndex : idx,
          ...(item.fileName ? { fileName: item.fileName } : {}),
          ...(safeThumb
            ? { thumbnailDataUrl: safeThumb, previewUrl: safeThumb }
            : {}),
          ...(typeof item.sizeKb === 'number' ? { sizeKb: item.sizeKb } : {}),
          ...(typeof item.width === 'number' ? { width: item.width } : {}),
          ...(typeof item.height === 'number' ? { height: item.height } : {}),
          ...(typeof item.rotation === 'number'
            ? { rotation: item.rotation }
            : {}),
          ...(item.cropArea !== undefined ? { cropArea: item.cropArea } : {}),
          includeParentEnglish: Boolean(item.includeParentEnglish),
          ...(item.provider ? { provider: item.provider } : {}),
          status: item.status,
          ...(normalizedData ? { data: normalizedData } : {}),
          ...(item.meta ? { meta: item.meta } : {}),
          ...(item.error ? { error: item.error } : {}),
          createdAt: item.createdAt || new Date().toISOString(),
        };
      });
  } catch {
    return [];
  }
}

export function clearBatchStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(BATCH_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function readHistoryItems(): ScanHistoryItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ScanHistoryItem[];
    return Array.isArray(parsed) ? parsed.slice(0, MAX_HISTORY_ITEMS) : [];
  } catch {
    return [];
  }
}

export function writeHistoryItems(items: readonly ScanHistoryItem[]): void {
  if (typeof window === 'undefined') return;
  const bounded = items.slice(0, MAX_HISTORY_ITEMS);
  try {
    window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(bounded));
    window.dispatchEvent(new Event(STORAGE_EVENT));
  } catch {
    // Ignore quota issues
  }
}

/**
 * Reads fresh JSON from localStorage at commit time before prepending,
 * preventing concurrent overwrite races when concurrency = 2.
 */
export function appendHistoryItem(item: ScanHistoryItem): ScanHistoryItem[] {
  const latest = readHistoryItems().filter((existing) => existing.id !== item.id);
  const next = [item, ...latest].slice(0, MAX_HISTORY_ITEMS);
  writeHistoryItems(next);
  return next;
}
