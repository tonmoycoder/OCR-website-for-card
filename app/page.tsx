'use client';

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useTheme } from 'next-themes';
import {
  AlertCircle,
  History,
  Moon,
  RotateCcw,
  ScanText,
  Sun,
  Zap,
} from 'lucide-react';
import { CaptureZone } from '@/components/CaptureZone';
import { CropModal } from '@/components/CropModal';
import { HistoryDrawer, type ScanHistoryItem } from '@/components/HistoryDrawer';
import { PinGate } from '@/components/PinGate';
import { ResultCard } from '@/components/ResultCard';
import { ResultSkeleton } from '@/components/ResultSkeleton';
import { processImageForScan, type ProcessedImageResult } from '@/lib/compress-image';
import { normalizeDob, type ExtractedPersonData } from '@/lib/normalize-bd-doc';

const HISTORY_STORAGE_KEY = 'bd-docscan-history-v1';
const MAX_HISTORY_ITEMS = 15;
const HISTORY_EVENT = 'bd-docscan-history-change';
const EMPTY_HISTORY: ScanHistoryItem[] = [];

let cachedHistoryRaw: string | null = null;
let cachedHistoryItems: ScanHistoryItem[] = EMPTY_HISTORY;

const emptySubscribe = () => () => {};

function subscribeHistory(callback: () => void) {
  window.addEventListener('storage', callback);
  window.addEventListener(HISTORY_EVENT, callback);
  return () => {
    window.removeEventListener('storage', callback);
    window.removeEventListener(HISTORY_EVENT, callback);
  };
}

function getHistorySnapshot(): ScanHistoryItem[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (raw === cachedHistoryRaw) {
      return cachedHistoryItems;
    }
    cachedHistoryRaw = raw;
    if (!raw) {
      cachedHistoryItems = EMPTY_HISTORY;
      return cachedHistoryItems;
    }
    const parsed = JSON.parse(raw) as ScanHistoryItem[];
    cachedHistoryItems = Array.isArray(parsed)
      ? parsed.slice(0, MAX_HISTORY_ITEMS)
      : EMPTY_HISTORY;
    return cachedHistoryItems;
  } catch {
    return EMPTY_HISTORY;
  }
}

interface ScanMeta {
  elapsedMs: number;
  passUsed: 'fast' | 'accurate-retry' | 'fallback';
  modelUsed?: string;
}

export default function HomePage() {
  const { resolvedTheme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
  const history = useSyncExternalStore(
    subscribeHistory,
    getHistorySnapshot,
    () => EMPTY_HISTORY
  );

  const [pinRequired, setPinRequired] = useState(false);
  const [pinUnlocked, setPinUnlocked] = useState(true);

  const [padZero, setPadZero] = useState(true);
  const [quickScan, setQuickScan] = useState(false);
  const [pendingCropUrl, setPendingCropUrl] = useState<string | null>(null);
  const [previewInfo, setPreviewInfo] = useState<{
    previewUrl: string;
    sizeKb: number;
    formatLabel: string;
    meta?: ScanMeta;
  } | null>(null);

  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ExtractedPersonData | null>(null);
  const [activeHistoryId, setActiveHistoryId] = useState<string | null>(null);

  const [historyOpen, setHistoryOpen] = useState(false);

  useEffect(() => {
    fetch('/api/auth')
      .then((res) => res.json())
      .then((info: { pinRequired?: boolean; unlocked?: boolean }) => {
        if (info.pinRequired && !info.unlocked) {
          setPinRequired(true);
          setPinUnlocked(false);
        }
      })
      .catch(() => {
        // Non-blocking
      });
  }, []);

  const persistHistory = useCallback((items: ScanHistoryItem[]) => {
    try {
      const serialized = JSON.stringify(items);
      cachedHistoryRaw = serialized;
      cachedHistoryItems = items;
      localStorage.setItem(HISTORY_STORAGE_KEY, serialized);
      window.dispatchEvent(new Event(HISTORY_EVENT));
    } catch {
      // Ignore storage quota issues
    }
  }, []);

  const handleScanReady = useCallback(
    async (processed: ProcessedImageResult) => {
      setPendingCropUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });

      setPreviewInfo((prev) => {
        if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
        return {
          previewUrl: processed.previewUrl,
          sizeKb: Math.max(1, Math.round(processed.sizeBytes / 1024)),
          formatLabel: processed.mimeType === 'image/webp' ? 'WebP' : 'JPEG',
        };
      });
      setScanning(true);
      setError(null);
      setResult(null);

      const tClient0 = performance.now();

      try {
        const formData = new FormData();
        const ext = processed.mimeType === 'image/webp' ? 'webp' : 'jpg';
        formData.append('image', processed.blob, `doc.${ext}`);
        formData.append('padZero', String(padZero));

        const res = await fetch('/api/scan', {
          method: 'POST',
          body: formData,
        });

        const payload = (await res.json()) as {
          data?: ExtractedPersonData;
          meta?: ScanMeta;
          modelUsed?: string;
          error?: string;
        };

        if (res.status === 401) {
          setPinRequired(true);
          setPinUnlocked(false);
          setScanning(false);
          return;
        }

        if (!res.ok || !payload.data) {
          setError(payload.error || 'ডকুমেন্টটি স্ক্যান করা যায়নি।');
          return;
        }

        const totalClientMs = Math.round(performance.now() - tClient0);
        const newItem: ScanHistoryItem = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          scannedAt: new Date().toISOString(),
          data: payload.data,
        };

        setResult(payload.data);
        setActiveHistoryId(newItem.id);
        setPreviewInfo((prev) =>
          prev
            ? {
                ...prev,
                meta: payload.meta ?? {
                  elapsedMs: totalClientMs,
                  passUsed: 'fast',
                  modelUsed: payload.modelUsed,
                },
              }
            : prev
        );
        persistHistory([newItem, ...history].slice(0, MAX_HISTORY_ITEMS));
      } catch {
        setError('সার্ভারের সাথে সংযোগ ব্যর্থ হয়েছে। ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করুন।');
      } finally {
        setScanning(false);
      }
    },
    [history, padZero, persistHistory]
  );

  const handleImageSelected = useCallback(
    async (file: File) => {
      setError(null);
      const objectUrl = URL.createObjectURL(file);

      if (quickScan) {
        try {
          setScanning(true);
          const processed = await processImageForScan(objectUrl, 0, null);
          URL.revokeObjectURL(objectUrl);
          await handleScanReady(processed);
        } catch (err) {
          URL.revokeObjectURL(objectUrl);
          setScanning(false);
          setError(err instanceof Error ? err.message : 'ছবি প্রসেস করা যায়নি।');
        }
        return;
      }

      setPendingCropUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return objectUrl;
      });
    },
    [handleScanReady, quickScan]
  );

  const handleCancelCrop = useCallback(() => {
    setPendingCropUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  }, []);

  function handleResultChange(updated: ExtractedPersonData) {
    setResult(updated);
    if (activeHistoryId) {
      const nextHistory = history.map((item) =>
        item.id === activeHistoryId ? { ...item, data: updated } : item
      );
      persistHistory(nextHistory);
    }
  }

  function handleTogglePadZero() {
    const nextPad = !padZero;
    setPadZero(nextPad);
    if (result && result.dob) {
      const reformatted = normalizeDob(result.dob, nextPad);
      handleResultChange({ ...result, dob: reformatted });
    }
  }

  function handleReset() {
    setResult(null);
    setError(null);
    setPreviewInfo((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
    setActiveHistoryId(null);
    setScanning(false);
  }

  return (
    <div className="min-h-dvh flex flex-col bg-slate-50 dark:bg-slate-950">
      {pinRequired && !pinUnlocked && (
        <PinGate
          onUnlocked={() => {
            setPinUnlocked(true);
            setPinRequired(false);
          }}
        />
      )}

      {pendingCropUrl && (
        <CropModal
          imageSrc={pendingCropUrl}
          onCancel={handleCancelCrop}
          onScanReady={handleScanReady}
        />
      )}

      <HistoryDrawer
        open={historyOpen}
        items={history}
        onClose={() => setHistoryOpen(false)}
        onSelect={(item) => {
          setResult({
            ...item.data,
            dob: item.data.dob ? normalizeDob(item.data.dob, padZero) : '',
          });
          setActiveHistoryId(item.id);
          setError(null);
          setPreviewInfo((prev) => {
            if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
            return null;
          });
        }}
        onDelete={(id) => {
          const filtered = history.filter((i) => i.id !== id);
          persistHistory(filtered);
          if (activeHistoryId === id) {
            setActiveHistoryId(null);
          }
        }}
        onClearAll={() => {
          persistHistory([]);
          setActiveHistoryId(null);
        }}
      />

      {/* Sticky Header */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur-md dark:border-slate-800 dark:bg-slate-950/95">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-2 px-3 py-2.5 sm:px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-2xs">
              <ScanText className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-bold tracking-tight text-slate-900 sm:text-base dark:text-slate-100">
                BD DocScan Pro
              </h1>
              <p className="font-bangla truncate text-[11px] text-slate-500 dark:text-slate-400">
                NID ও জন্ম নিবন্ধন OCR
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {/* Quick Scan Header Shortcut (desktop/tablet; mobile uses CaptureZone switch) */}
            <button
              type="button"
              onClick={() => setQuickScan((q) => !q)}
              title="Quick Scan (স্কিপ ক্রপ) চালু/বন্ধ করুন"
              aria-pressed={quickScan}
              className={`hidden sm:flex min-h-[40px] items-center gap-1 rounded-xl border px-2.5 text-xs font-semibold transition ${
                quickScan
                  ? 'border-emerald-500 bg-emerald-50 text-emerald-700 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                  : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              <Zap className="h-3.5 w-3.5" />
              <span>Quick</span>
            </button>

            {/* Date Format Toggle (04 vs 4) */}
            <button
              type="button"
              onClick={handleTogglePadZero}
              title="তারিখের ফরম্যাট পরিবর্তন (13/04/2001 বনাম 13/4/2001)"
              className="font-mono-code flex min-h-[40px] items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <span className="font-bangla hidden text-[11px] font-normal text-slate-500 sm:inline dark:text-slate-400">
                তারিখ:
              </span>
              {padZero ? '04' : '4'}
            </button>

            {/* History Drawer Button */}
            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              aria-label="হিস্ট্রি দেখুন"
              className="relative flex h-10 min-w-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <History className="h-4 w-4" />
              {history.length > 0 && (
                <span className="font-mono-code rounded-full bg-emerald-600 px-1.5 py-0.2 text-[10px] font-bold text-white">
                  {history.length}
                </span>
              )}
            </button>

            {/* Theme Toggle */}
            <button
              type="button"
              onClick={() =>
                setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')
              }
              aria-label="থিম পরিবর্তন করুন"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              {mounted && resolvedTheme === 'dark' ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>

            {/* Quick Reset */}
            {(result || error || scanning) && (
              <button
                type="button"
                onClick={handleReset}
                aria-label="রিসেট করুন"
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-2xl flex-1 space-y-4 px-3 py-4 sm:px-4 sm:py-6">
        {!result && !scanning && (
          <CaptureZone
            onImageSelected={handleImageSelected}
            quickScan={quickScan}
            onToggleQuickScan={() => setQuickScan((q) => !q)}
            disabled={scanning}
          />
        )}

        {/* Scanned Image Preview Strip with Timing Badge */}
        {previewInfo && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex min-w-0 items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={previewInfo.previewUrl}
                alt="স্ক্যান করা ডকুমেন্ট প্রিভিউ"
                className="h-12 w-16 shrink-0 rounded-lg border border-slate-200 object-cover dark:border-slate-700"
              />
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <p className="font-bangla truncate text-xs font-semibold text-slate-800 dark:text-slate-200">
                    {scanning ? 'AI দিয়ে ডকুমেন্ট পড়া হচ্ছে...' : 'স্ক্যান সম্পন্ন'}
                  </p>
                  {previewInfo.meta && (
                    <span
                      className={`font-mono-code inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        previewInfo.meta.passUsed === 'fast'
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300'
                      }`}
                    >
                      {(previewInfo.meta.elapsedMs / 1000).toFixed(1)}s •{' '}
                      {previewInfo.meta.passUsed === 'fast'
                        ? 'Fast'
                        : 'Deep Verified'}
                    </span>
                  )}
                </div>
                <p className="font-mono-code text-[11px] text-slate-500 dark:text-slate-400">
                  {previewInfo.sizeKb} KB {previewInfo.formatLabel}
                  {previewInfo.meta?.modelUsed ? ` • ${previewInfo.meta.modelUsed}` : ''}
                </p>
              </div>
            </div>

            {!scanning && (
              <button
                type="button"
                onClick={handleReset}
                className="font-bangla min-h-[40px] shrink-0 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                অন্য ছবি নিন
              </button>
            )}
          </div>
        )}

        {/* Error Alert */}
        {error && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" />
              <div className="space-y-2">
                <p className="font-bangla text-sm font-medium">{error}</p>
                <button
                  type="button"
                  onClick={handleReset}
                  className="font-bangla inline-flex min-h-[40px] items-center rounded-lg bg-rose-600 px-3.5 text-xs font-semibold text-white hover:bg-rose-700"
                >
                  আবার চেষ্টা করুন
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Skeleton Loader */}
        {scanning && <ResultSkeleton />}

        {/* Extracted Result Cards */}
        {result && !scanning && (
          <ResultCard
            data={result}
            onChange={handleResultChange}
            onReset={handleReset}
          />
        )}
      </main>
    </div>
  );
}
