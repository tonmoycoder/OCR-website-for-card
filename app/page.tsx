'use client';

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useTheme } from 'next-themes';
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Crop,
  History,
  Loader2,
  Moon,
  RefreshCw,
  RotateCcw,
  ScanSearch,
  ScanText,
  Sun,
  Users,
  WifiOff,
  Zap,
} from 'lucide-react';
import { CaptureZone } from '@/components/CaptureZone';
import { CropModal } from '@/components/CropModal';
import { FamilyDrawer, type FamilyMemberItem } from '@/components/FamilyDrawer';
import { HistoryDrawer, type ScanHistoryItem } from '@/components/HistoryDrawer';
import { PinGate } from '@/components/PinGate';
import { ResultCard } from '@/components/ResultCard';
import { ResultSkeleton } from '@/components/ResultSkeleton';
import { processImageForScan, type ProcessedImageResult } from '@/lib/compress-image';
import {
  normalizeDob,
  normalizeExtractedData,
  type ExtractedPersonData,
} from '@/lib/normalize-bd-doc';
import { runOfflineTesseractOcr } from '@/lib/offline-ocr';

const HISTORY_STORAGE_KEY = 'bd-docscan-history-v1';
const FAMILY_STORAGE_KEY = 'bd-docscan-family-v1';
const PARENT_ENGLISH_STORAGE_KEY = 'bd_ocr_include_parent_en';
const MAX_HISTORY_ITEMS = 15;
const STORAGE_EVENT = 'bd-docscan-storage-change';
const EMPTY_HISTORY: ScanHistoryItem[] = [];
const EMPTY_FAMILY: FamilyMemberItem[] = [];

let cachedHistoryRaw: string | null = null;
let cachedHistoryItems: ScanHistoryItem[] = EMPTY_HISTORY;
let cachedFamilyRaw: string | null = null;
let cachedFamilyItems: FamilyMemberItem[] = EMPTY_FAMILY;

const emptySubscribe = () => () => {};

function getParentEnglishSnapshot(): boolean {
  try {
    return localStorage.getItem(PARENT_ENGLISH_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function subscribeStorage(callback: () => void) {
  window.addEventListener('storage', callback);
  window.addEventListener(STORAGE_EVENT, callback);
  return () => {
    window.removeEventListener('storage', callback);
    window.removeEventListener(STORAGE_EVENT, callback);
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

function getFamilySnapshot(): FamilyMemberItem[] {
  try {
    const raw = localStorage.getItem(FAMILY_STORAGE_KEY);
    if (raw === cachedFamilyRaw) {
      return cachedFamilyItems;
    }
    cachedFamilyRaw = raw;
    if (!raw) {
      cachedFamilyItems = EMPTY_FAMILY;
      return cachedFamilyItems;
    }
    const parsed = JSON.parse(raw) as FamilyMemberItem[];
    cachedFamilyItems = Array.isArray(parsed) ? parsed : EMPTY_FAMILY;
    return cachedFamilyItems;
  } catch {
    return EMPTY_FAMILY;
  }
}

interface ScanMeta {
  elapsedMs: number;
  modelUsed?: string;
  keyIndexUsed?: number;
  deepScan?: boolean;
  includeParentEnglish?: boolean;
  isOffline?: boolean;
}

interface ScanErrorState {
  code: string;
  status?: number;
  message: string;
  debug: string;
}

export default function HomePage() {
  const { resolvedTheme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
  const history = useSyncExternalStore(
    subscribeStorage,
    getHistorySnapshot,
    () => EMPTY_HISTORY
  );
  const familyMembers = useSyncExternalStore(
    subscribeStorage,
    getFamilySnapshot,
    () => EMPTY_FAMILY
  );
  const includeParentEnglish = useSyncExternalStore(
    subscribeStorage,
    getParentEnglishSnapshot,
    () => false
  );

  const [pinRequired, setPinRequired] = useState(false);
  const [pinUnlocked, setPinUnlocked] = useState(true);

  const [padZero, setPadZero] = useState(true);
  // Zero extra step by default: scan starts immediately on selection, with 1-tap Crop in preview bar
  const [quickScan, setQuickScan] = useState(true);
  const [pendingCropUrl, setPendingCropUrl] = useState<string | null>(null);
  const [previewInfo, setPreviewInfo] = useState<{
    previewUrl: string;
    sizeKb: number;
    width: number;
    height: number;
    meta?: ScanMeta;
  } | null>(null);

  const [lastRawFileUrl, setLastRawFileUrl] = useState<string | null>(null);
  const [lastProcessed, setLastProcessed] = useState<ProcessedImageResult | null>(null);

  const [scanning, setScanning] = useState(false);
  const [offlineRunning, setOfflineRunning] = useState(false);
  const [offlineProgress, setOfflineProgress] = useState(0);
  const [offlineStage, setOfflineStage] = useState('');
  const [error, setError] = useState<ScanErrorState | null>(null);
  const [showDebug, setShowDebug] = useState(false);
  const [result, setResult] = useState<ExtractedPersonData | null>(null);
  const [activeScanKey, setActiveScanKey] = useState<string>('initial');
  const [activeHistoryId, setActiveHistoryId] = useState<string | null>(null);
  const [addedFamilyScanKey, setAddedFamilyScanKey] = useState<string | null>(null);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [familyOpen, setFamilyOpen] = useState(false);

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
      window.dispatchEvent(new Event(STORAGE_EVENT));
    } catch {
      // Ignore storage quota issues
    }
  }, []);

  const persistFamily = useCallback((items: FamilyMemberItem[]) => {
    try {
      const serialized = JSON.stringify(items);
      cachedFamilyRaw = serialized;
      cachedFamilyItems = items;
      localStorage.setItem(FAMILY_STORAGE_KEY, serialized);
      window.dispatchEvent(new Event(STORAGE_EVENT));
    } catch {
      // Ignore storage quota issues
    }
  }, []);

  const runCloudScan = useCallback(
    async (processed: ProcessedImageResult, deepScan = false) => {
      setLastProcessed(processed);

      setPreviewInfo((prev) => {
        if (prev?.previewUrl && prev.previewUrl !== processed.previewUrl) {
          URL.revokeObjectURL(prev.previewUrl);
        }
        return {
          previewUrl: processed.previewUrl,
          sizeKb: Math.max(1, Math.round(processed.sizeBytes / 1024)),
          width: processed.width,
          height: processed.height,
        };
      });
      setScanning(true);
      setError(null);
      setShowDebug(false);
      setResult(null);

      const tClient0 = performance.now();

      try {
        const formData = new FormData();
        formData.append('image', processed.blob, 'document.jpg');
        formData.append('padZero', String(padZero));
        formData.append('deepMode', String(deepScan));
        formData.append('deepScan', String(deepScan));
        formData.append('includeParentEnglish', String(includeParentEnglish));

        const res = await fetch('/api/scan', {
          method: 'POST',
          body: formData,
        });

        const payload = (await res.json()) as {
          ok?: boolean;
          code?: string;
          data?: ExtractedPersonData;
          meta?: ScanMeta;
          modelUsed?: string;
          error?: string;
          debug?: string;
        };

        if (res.status === 401 && payload.code === 'UNAUTHORIZED') {
          setPinRequired(true);
          setPinUnlocked(false);
          setScanning(false);
          return;
        }

        if (!res.ok || payload.ok === false || !payload.data) {
          setError({
            code: payload.code || `HTTP_${res.status}`,
            status: res.status,
            message: payload.error || 'ডকুমেন্টটি স্ক্যান করা যায়নি।',
            debug: payload.debug || `HTTP ${res.status}`,
          });
          return;
        }

        const totalClientMs = Math.round(performance.now() - tClient0);
        const scanId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const newItem: ScanHistoryItem = {
          id: scanId,
          scannedAt: new Date().toISOString(),
          data: payload.data,
        };

        setResult(payload.data);
        setActiveScanKey(scanId);
        setActiveHistoryId(scanId);
        setAddedFamilyScanKey(null);
        setPreviewInfo((prev) =>
          prev
            ? {
                ...prev,
                meta: payload.meta ?? {
                  elapsedMs: totalClientMs,
                  modelUsed: payload.modelUsed,
                  deepScan,
                  includeParentEnglish,
                },
              }
            : prev
        );
        persistHistory([newItem, ...history].slice(0, MAX_HISTORY_ITEMS));
      } catch (err) {
        setError({
          code: 'NETWORK_ERROR',
          message:
            'সার্ভারের সাথে সংযোগ ব্যর্থ হয়েছে। ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করুন অথবা অফলাইন স্ক্যান ব্যবহার করুন।',
          debug: err instanceof Error ? err.message : 'Fetch failed',
        });
      } finally {
        setScanning(false);
      }
    },
    [history, includeParentEnglish, padZero, persistHistory]
  );

  const handleScanReady = useCallback(
    async (processed: ProcessedImageResult) => {
      setPendingCropUrl(null);
      await runCloudScan(processed, false);
    },
    [runCloudScan]
  );

  const handleImageSelected = useCallback(
    async (file: File) => {
      setError(null);
      setShowDebug(false);
      const objectUrl = URL.createObjectURL(file);
      setLastRawFileUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return objectUrl;
      });

      if (quickScan) {
        try {
          setScanning(true);
          const processed = await processImageForScan(objectUrl, 0, null);
          await runCloudScan(processed, false);
        } catch (err) {
          setScanning(false);
          setError({
            code: 'CLIENT_IMAGE_ERROR',
            message: err instanceof Error ? err.message : 'ছবি প্রসেস করা যায়নি।',
            debug: err instanceof Error ? err.message : 'Canvas processing error',
          });
        }
        return;
      }

      setPendingCropUrl(objectUrl);
    },
    [quickScan, runCloudScan]
  );

  const handleCancelCrop = useCallback(() => {
    setPendingCropUrl(null);
  }, []);

  async function handleOfflineScan() {
    if (!lastProcessed) return;

    setOfflineRunning(true);
    setOfflineProgress(0);
    setOfflineStage('প্রস্তুত হচ্ছে...');
    setError(null);

    try {
      const offline = await runOfflineTesseractOcr(
        lastProcessed.blob,
        padZero,
        (pct, stage) => {
          setOfflineProgress(pct);
          if (stage) setOfflineStage(stage);
        },
        includeParentEnglish
      );

      const scanId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const newItem: ScanHistoryItem = {
        id: scanId,
        scannedAt: new Date().toISOString(),
        data: offline.data,
      };

      setResult(offline.data);
      setActiveScanKey(scanId);
      setActiveHistoryId(scanId);
      setAddedFamilyScanKey(null);
      setPreviewInfo((prev) =>
        prev
          ? {
              ...prev,
              meta: {
                elapsedMs: offline.elapsedMs,
                modelUsed: offline.usedBanglaPass ? 'Offline ben+eng' : 'Offline eng',
                isOffline: true,
              },
            }
          : prev
      );
      persistHistory([newItem, ...history].slice(0, MAX_HISTORY_ITEMS));
    } catch (err) {
      setError({
        code: 'OFFLINE_OCR_FAILED',
        message: 'অফলাইন স্ক্যান চালু করা যায়নি। ছবিটি আবার দিয়ে চেষ্টা করুন।',
        debug: err instanceof Error ? err.message : 'Tesseract worker failed',
      });
    } finally {
      setOfflineRunning(false);
    }
  }

  function handleResultChange(updated: ExtractedPersonData) {
    setResult(updated);
    if (activeHistoryId) {
      const nextHistory = history.map((item) =>
        item.id === activeHistoryId ? { ...item, data: updated } : item
      );
      persistHistory(nextHistory);
    }
  }

  function handleAddToFamily() {
    if (!result) return;
    const member: FamilyMemberItem = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      addedAt: new Date().toISOString(),
      data: result,
    };
    persistFamily([...familyMembers, member]);
    setAddedFamilyScanKey(activeScanKey);
  }

  function handleToggleIncludeParentEnglish() {
    const next = !includeParentEnglish;
    try {
      localStorage.setItem(PARENT_ENGLISH_STORAGE_KEY, next ? 'true' : 'false');
      window.dispatchEvent(new Event(STORAGE_EVENT));
    } catch {
      // Ignore storage quota issues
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
    setShowDebug(false);
    setPreviewInfo((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
    setLastRawFileUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setLastProcessed(null);
    setActiveHistoryId(null);
    setAddedFamilyScanKey(null);
    setScanning(false);
    setOfflineRunning(false);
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
          const migrated = normalizeExtractedData(item.data, {
            padZero,
            includeParentEnglish: Boolean(
              item.data.fatherNameEnglish || item.data.motherNameEnglish
            ),
          });
          setResult(migrated);
          setActiveScanKey(item.id);
          setActiveHistoryId(item.id);
          setAddedFamilyScanKey(null);
          setError(null);
          setShowDebug(false);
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

      <FamilyDrawer
        open={familyOpen}
        members={familyMembers}
        onClose={() => setFamilyOpen(false)}
        onSelect={(member) => {
          const migrated = normalizeExtractedData(member.data, {
            padZero,
            includeParentEnglish: Boolean(
              member.data.fatherNameEnglish || member.data.motherNameEnglish
            ),
          });
          setResult(migrated);
          setActiveScanKey(member.id);
          setActiveHistoryId(null);
          setAddedFamilyScanKey(member.id);
          setError(null);
          setShowDebug(false);
        }}
        onRemove={(id) => {
          persistFamily(familyMembers.filter((m) => m.id !== id));
        }}
        onClearFamily={() => {
          persistFamily([]);
          setAddedFamilyScanKey(null);
        }}
      />

      {/* Sticky Header */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur-md dark:border-slate-800 dark:bg-slate-950/95">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-2 px-3 py-2.5 sm:px-4">
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-2xs sm:h-10 sm:w-10">
              <ScanText className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-bold tracking-tight text-slate-900 sm:text-base dark:text-slate-100">
                BD DocScan Pro
              </h1>
              <p className="font-bangla truncate text-[11px] text-slate-500 dark:text-slate-400">
                ফ্যামিলি কার্ড OCR
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {/* Family Batch Queue Button */}
            <button
              type="button"
              onClick={() => setFamilyOpen(true)}
              aria-label="পরিবার তালিকা দেখুন"
              className="font-bangla relative flex h-10 items-center justify-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50/70 px-2.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300 dark:hover:bg-emerald-950/60"
            >
              <Users className="h-4 w-4" />
              <span className="hidden sm:inline">পরিবার</span>
              <span className="font-mono-code rounded-full bg-emerald-600 px-1.5 py-0.2 text-[10px] font-bold text-white">
                {familyMembers.length}
              </span>
            </button>

            {/* Quick Scan Header Shortcut (desktop/tablet) */}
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
              className="font-mono-code flex min-h-[40px] items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 sm:px-2.5 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              {padZero ? '04' : '4'}
            </button>

            {/* History Drawer Button */}
            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              aria-label="হিস্ট্রি দেখুন"
              className="relative flex h-10 min-w-[40px] items-center justify-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <History className="h-4 w-4" />
              {history.length > 0 && (
                <span className="font-mono-code rounded-full bg-slate-700 px-1.5 py-0.2 text-[10px] font-bold text-white dark:bg-slate-600">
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
            {(result || error || scanning || offlineRunning) && (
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
        {!result && !scanning && !offlineRunning && (
          <CaptureZone
            onImageSelected={handleImageSelected}
            quickScan={quickScan}
            onToggleQuickScan={() => setQuickScan((q) => !q)}
            includeParentEnglish={includeParentEnglish}
            onToggleIncludeParentEnglish={handleToggleIncludeParentEnglish}
            disabled={scanning || offlineRunning}
          />
        )}

        {/* Scanned Image Preview Strip with Resolution, Size, Timing & Optional Crop */}
        {previewInfo && (
          <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-3">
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
                      {scanning
                        ? 'AI দিয়ে ডকুমেন্ট পড়া হচ্ছে...'
                        : offlineRunning
                          ? `অফলাইন OCR চলছে (${offlineProgress}%)...`
                          : error
                            ? 'স্ক্যান ব্যর্থ হয়েছে'
                            : 'স্ক্যান সম্পন্ন'}
                    </p>
                    {previewInfo.meta && (
                      <span
                        className={`font-mono-code inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          previewInfo.meta.isOffline
                            ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                            : previewInfo.meta.deepScan
                              ? 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300'
                              : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                        }`}
                      >
                        {(previewInfo.meta.elapsedMs / 1000).toFixed(1)}s •{' '}
                        {previewInfo.meta.modelUsed || 'gemini'}
                      </span>
                    )}
                  </div>
                  <p className="font-mono-code text-[11px] text-slate-500 dark:text-slate-400">
                    {previewInfo.sizeKb} KB JPEG • {previewInfo.width}×{previewInfo.height}
                  </p>
                </div>
              </div>

              {!scanning && !offlineRunning && (
                <button
                  type="button"
                  onClick={handleReset}
                  className="font-bangla min-h-[40px] shrink-0 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  অন্য ছবি নিন
                </button>
              )}
            </div>

            {/* Action strip: Optional Crop Card & Deep Re-Scan */}
            {!scanning && !offlineRunning && lastProcessed && (
              <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2.5 dark:border-slate-800">
                {lastRawFileUrl && (
                  <button
                    type="button"
                    onClick={() => setPendingCropUrl(lastRawFileUrl)}
                    className="font-bangla inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    <Crop className="h-3.5 w-3.5" />
                    ক্রপ করুন (Crop Card)
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    void runCloudScan(lastProcessed, true);
                  }}
                  className="font-bangla inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 text-xs font-semibold text-sky-800 hover:bg-sky-100 dark:border-sky-800/70 dark:bg-sky-950/40 dark:text-sky-300 dark:hover:bg-sky-950/60"
                >
                  <ScanSearch className="h-3.5 w-3.5" />
                  গভীর স্ক্যান (Deep Re-Scan)
                </button>
              </div>
            )}
          </div>
        )}

        {/* Transparent Error Card with Collapsible Debug Info & Offline Fallback */}
        {error && !scanning && !offlineRunning && (
          <div
            role="alert"
            className="space-y-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-950 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-100"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono-code rounded bg-rose-200/80 px-1.5 py-0.5 text-[11px] font-bold text-rose-900 dark:bg-rose-900/70 dark:text-rose-200">
                    {error.code}
                  </span>
                  {error.status && (
                    <span className="font-mono-code text-[11px] text-rose-700 dark:text-rose-300">
                      HTTP {error.status}
                    </span>
                  )}
                </div>
                <p className="font-bangla text-sm font-semibold leading-relaxed">
                  {error.message}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {lastProcessed && (
                <button
                  type="button"
                  onClick={() => {
                    void runCloudScan(lastProcessed, false);
                  }}
                  className="font-bangla inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700"
                >
                  <RefreshCw className="h-4 w-4" />
                  আবার চেষ্টা করুন
                </button>
              )}

              {lastProcessed && (
                <button
                  type="button"
                  onClick={handleOfflineScan}
                  className="font-bangla inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
                >
                  <WifiOff className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                  অফলাইন স্ক্যান (বাংলা + ইংরেজি — ফ্রি)
                </button>
              )}
            </div>

            <div className="border-t border-rose-200/80 pt-2 dark:border-rose-900/60">
              <button
                type="button"
                onClick={() => setShowDebug((s) => !s)}
                className="font-bangla inline-flex min-h-[36px] items-center gap-1.5 text-xs font-medium text-rose-800 hover:underline dark:text-rose-300"
              >
                টেকনিক্যাল ডিবাগ তথ্য
                {showDebug ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>

              {showDebug && (
                <pre className="font-mono-code mt-2 whitespace-pre-wrap break-all rounded-lg border border-rose-200 bg-white/80 p-2.5 text-[11px] text-rose-950 dark:border-rose-900/60 dark:bg-slate-950/70 dark:text-rose-200">
                  {`code: ${error.code}\nstatus: ${error.status ?? 'n/a'}\ndetail: ${error.debug}`}
                </pre>
              )}
            </div>
          </div>
        )}

        {/* Offline OCR Progress Card */}
        {offlineRunning && (
          <div className="flex items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
            <Loader2 className="h-5 w-5 animate-spin shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <p className="font-bangla text-sm font-semibold">
                {offlineStage || `ব্রাউজারে অফলাইন OCR চলছে (${offlineProgress}%)...`}
              </p>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-amber-200 dark:bg-amber-900/60">
                <div
                  className="h-full rounded-full bg-amber-600 transition-all duration-200 dark:bg-amber-400"
                  style={{ width: `${Math.min(100, Math.max(5, offlineProgress))}%` }}
                />
              </div>
              <p className="font-bangla text-xs opacity-80">
                প্রথমবার বাংলা + ইংরেজি অফলাইন মডেল লোড হতে কয়েক সেকেন্ড লাগতে পারে ({offlineProgress}%)
              </p>
            </div>
          </div>
        )}

        {/* Skeleton Loader */}
        {scanning && <ResultSkeleton />}

        {/* Extracted Result Cards (6 core or 8 full fields + Copy Tracker + Age Pill + Add to Family) */}
        {result && !scanning && !offlineRunning && (
          <ResultCard
            key={activeScanKey}
            data={result}
            onChange={handleResultChange}
            onReset={handleReset}
            onAddToFamily={handleAddToFamily}
            isAddedToFamily={addedFamilyScanKey === activeScanKey}
            showParentEnglishDefault={
              previewInfo?.meta?.includeParentEnglish ?? includeParentEnglish
            }
          />
        )}

        <footer className="pb-2 pt-2 text-center font-bangla text-[11px] text-slate-400 dark:text-slate-500">
          v3.1 • Smart Dual-Mode BD OCR
        </footer>
      </main>
    </div>
  );
}
