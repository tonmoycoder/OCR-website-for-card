'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useTheme } from 'next-themes';
import {
  Check,
  Copy,
  Cpu,
  History,
  ImagePlus,
  Moon,
  RotateCcw,
  ScanText,
  Sun,
  Users,
} from 'lucide-react';
import { CaptureZone } from '@/components/CaptureZone';
import { CropModal, type CropModalResultMeta } from '@/components/CropModal';
import { FamilyDrawer, type FamilyMemberItem } from '@/components/FamilyDrawer';
import { HistoryDrawer, type ScanHistoryItem } from '@/components/HistoryDrawer';
import { MemberResultBlock } from '@/components/MemberResultBlock';
import { PinGate } from '@/components/PinGate';
import { StagingStrip } from '@/components/StagingStrip';
import {
  appendHistoryItem,
  clearBatchStorage,
  createThumbnailDataUrl,
  formatBatchTsv,
  HISTORY_STORAGE_KEY,
  loadBatchCards,
  MAX_HISTORY_ITEMS,
  runWithConcurrency,
  saveBatchCards,
  STORAGE_EVENT,
  toBanglaDigits,
  writeHistoryItems,
  type BatchCardItem,
  type ScanMeta,
} from '@/lib/batch-queue';
import { validateBirthRegNumber } from '@/lib/bd-brc-validator';
import {
  processImageForScan,
  type ProcessedImageResult,
} from '@/lib/compress-image';
import {
  normalizeDob,
  normalizeExtractedData,
  type ExtractedPersonData,
} from '@/lib/normalize-bd-doc';
import type {
  ScanDebugInfo,
  ScanProviderPreference,
} from '@/lib/vision-engine';

const EMPTY_HISTORY: ScanHistoryItem[] = [];

let cachedHistoryRaw: string | null = null;
let cachedHistoryItems: ScanHistoryItem[] = EMPTY_HISTORY;

const emptySubscribe = () => () => {};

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

function revokeCardBlobUrls(card: BatchCardItem) {
  if (card.rawFileUrl?.startsWith('blob:')) {
    URL.revokeObjectURL(card.rawFileUrl);
  }
  if (
    card.previewUrl?.startsWith('blob:') &&
    card.previewUrl !== card.rawFileUrl
  ) {
    URL.revokeObjectURL(card.previewUrl);
  }
  if (
    card.processedResult?.previewUrl?.startsWith('blob:') &&
    card.processedResult.previewUrl !== card.previewUrl
  ) {
    URL.revokeObjectURL(card.processedResult.previewUrl);
  }
}

interface CropModalTarget {
  cardId: string;
  mode: 'staging' | 'rescan';
  imageSrc: string;
  initialRotation: number;
}

interface ScanApiPayload {
  ok?: boolean;
  code?: string;
  httpStatus?: number;
  data?: ExtractedPersonData;
  meta?: ScanMeta;
  modelUsed?: string;
  error?: string;
  debug?: string;
  debugInfo?: ScanDebugInfo;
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

  const [pinRequired, setPinRequired] = useState(false);
  const [pinUnlocked, setPinUnlocked] = useState(true);
  const [padZero, setPadZero] = useState(true);
  const [provider, setProvider] = useState<ScanProviderPreference>('auto');

  const [cards, setCards] = useState<BatchCardItem[]>([]);
  const [batchCopied, setBatchCopied] = useState(false);
  const [cropTarget, setCropTarget] = useState<CropModalTarget | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [familyOpen, setFamilyOpen] = useState(false);

  const cardsRef = useRef<BatchCardItem[]>([]);
  const hydratedRef = useRef(false);
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const batchGenerationRef = useRef<number>(0);
  const nextOrderIndexRef = useRef<number>(0);
  const bottomFileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    cardsRef.current = cards;
  }, [cards]);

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

  // Rehydrate persisted batch cards strictly on client mount (prevents SSR hydration mismatch)
  useEffect(() => {
    const restored = loadBatchCards(true);
    if (restored.length > 0) {
      const maxOrder = restored.reduce(
        (acc, c) => Math.max(acc, c.orderIndex),
        -1
      );
      nextOrderIndexRef.current = maxOrder + 1;
      setCards(restored);
    }
    hydratedRef.current = true;
  }, []);

  // Persist 'done' | 'error' cards to localStorage whenever cards change after hydration
  useEffect(() => {
    if (!hydratedRef.current) return;
    saveBatchCards(cards);
  }, [cards]);

  // Cleanup blob URLs and abort pending requests on unmount
  useEffect(() => {
    const controllers = abortControllersRef.current;
    return () => {
      controllers.forEach((ctrl) => ctrl.abort());
      controllers.clear();
      cardsRef.current.forEach(revokeCardBlobUrls);
    };
  }, []);

  const executeScanForCard = useCallback(
    async (
      cardSnapshot: BatchCardItem,
      generation: number,
      options?: {
        deepScan?: boolean;
        processedOverride?: ProcessedImageResult;
        providerOverride?: ScanProviderPreference;
      }
    ) => {
      const isActiveCard = () =>
        batchGenerationRef.current === generation &&
        cardsRef.current.some((c) => c.id === cardSnapshot.id);

      if (!isActiveCard()) return;

      const deepScan = options?.deepScan ?? false;
      const activeProvider: ScanProviderPreference =
        options?.providerOverride ?? provider;
      const tClient0 = performance.now();

      try {
        let processed =
          options?.processedOverride ?? cardSnapshot.processedResult;

        if (!processed) {
          if (!cardSnapshot.rawFileUrl) {
            setCards((prev) =>
              prev.map((c) =>
                c.id === cardSnapshot.id
                  ? {
                      ...c,
                      status: 'error',
                      error: {
                        code: 'CLIENT_IMAGE_ERROR',
                        message:
                          'ছবিটি মেমোরিতে নেই। অনুগ্রহ করে ছবিটি আবার নির্বাচন করুন।',
                        debug: 'Missing rawFileUrl and processedResult',
                      },
                    }
                  : c
              )
            );
            return;
          }

          setCards((prev) =>
            prev.map((c) =>
              c.id === cardSnapshot.id ? { ...c, status: 'compressing' } : c
            )
          );

          processed = await processImageForScan(
            cardSnapshot.rawFileUrl,
            cardSnapshot.rotation ?? 0,
            cardSnapshot.cropArea ?? null
          );
        }

        if (!isActiveCard()) {
          if (
            !options?.processedOverride &&
            processed.previewUrl.startsWith('blob:')
          ) {
            URL.revokeObjectURL(processed.previewUrl);
          }
          return;
        }

        const thumbDataUrl =
          cardSnapshot.thumbnailDataUrl ||
          (await createThumbnailDataUrl(processed.blob));

        if (!isActiveCard()) return;

        const sizeKb = Math.max(1, Math.round(processed.sizeBytes / 1024));

        setCards((prev) =>
          prev.map((c) => {
            if (c.id !== cardSnapshot.id) return c;
            if (
              c.previewUrl?.startsWith('blob:') &&
              c.previewUrl !== c.rawFileUrl &&
              c.previewUrl !== processed.previewUrl
            ) {
              URL.revokeObjectURL(c.previewUrl);
            }
            return {
              ...c,
              provider: activeProvider,
              status: 'scanning',
              processedResult: processed,
              previewUrl: processed.previewUrl,
              thumbnailDataUrl: thumbDataUrl || c.thumbnailDataUrl,
              sizeKb,
              width: processed.width,
              height: processed.height,
              error: undefined,
            };
          })
        );

        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          setCards((prev) =>
            prev.map((c) =>
              c.id === cardSnapshot.id
                ? {
                    ...c,
                    provider: activeProvider,
                    status: 'error',
                    error: {
                      code: 'OFFLINE',
                      message: 'অফলাইন / ইন্টারনেট সংযোগ নেই',
                      debug: 'navigator.onLine === false before /api/scan',
                    },
                  }
                : c
            )
          );
          return;
        }

        const prevController = abortControllersRef.current.get(cardSnapshot.id);
        prevController?.abort();

        const controller = new AbortController();
        abortControllersRef.current.set(cardSnapshot.id, controller);

        const formData = new FormData();
        formData.append('image', processed.blob, 'document.jpg');
        formData.append('padZero', String(padZero));
        formData.append('deepMode', String(deepScan));
        formData.append('deepScan', String(deepScan));
        formData.append('provider', activeProvider);
        formData.append(
          'includeParentEnglish',
          String(cardSnapshot.includeParentEnglish)
        );

        const res = await fetch('/api/scan', {
          method: 'POST',
          body: formData,
          signal: controller.signal,
        });

        if (!isActiveCard()) return;

        const rawText = await res.text();
        if (!isActiveCard()) return;

        let payload: ScanApiPayload | null = null;
        let jsonParseErr = '';

        if (rawText.trim()) {
          try {
            payload = JSON.parse(rawText) as ScanApiPayload;
          } catch (parseErr) {
            jsonParseErr =
              parseErr instanceof Error ? parseErr.message : 'Invalid JSON';
          }
        }

        if (res.status === 401 && payload?.code === 'UNAUTHORIZED') {
          setPinRequired(true);
          setPinUnlocked(false);
          setCards((prev) =>
            prev.map((c) =>
              c.id === cardSnapshot.id ? { ...c, status: 'queued' } : c
            )
          );
          return;
        }

        if (!res.ok || !payload || payload.ok === false || !payload.data) {
          const httpStatus = payload?.httpStatus ?? res.status;
          const fallbackErrorMsg = `সার্ভার থেকে অপ্রত্যাশিত উত্তর পাওয়া গেছে (HTTP ${httpStatus})`;
          const fallbackDebug = jsonParseErr
            ? `Non-JSON response (${jsonParseErr}): ${rawText.slice(0, 180)}`
            : `HTTP ${httpStatus}`;

          setCards((prev) =>
            prev.map((c) =>
              c.id === cardSnapshot.id
                ? {
                    ...c,
                    provider: activeProvider,
                    status: 'error',
                    error: {
                      code: payload?.code || `HTTP_${httpStatus}`,
                      status: res.status,
                      httpStatus,
                      message: payload?.error || fallbackErrorMsg,
                      debug: payload?.debug || fallbackDebug,
                      ...(payload?.debugInfo
                        ? { debugInfo: payload.debugInfo }
                        : {}),
                    },
                  }
                : c
            )
          );
          return;
        }

        const totalClientMs = Math.round(performance.now() - tClient0);
        const finalData = payload.data;
        const finalMeta: ScanMeta = payload.meta ?? {
          elapsedMs: totalClientMs,
          providerUsed: activeProvider === 'sarvam' ? 'sarvam' : 'gemini',
          modelUsed: payload.modelUsed,
          deepScan,
          includeParentEnglish: cardSnapshot.includeParentEnglish,
        };

        setCards((prev) =>
          prev.map((c) =>
            c.id === cardSnapshot.id
              ? {
                  ...c,
                  provider: activeProvider,
                  status: 'done',
                  data: finalData,
                  meta: finalMeta,
                  error: undefined,
                }
              : c
          )
        );

        appendHistoryItem({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          scannedAt: new Date().toISOString(),
          data: finalData,
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        if (!isActiveCard()) return;

        const isOffline =
          typeof navigator !== 'undefined' && navigator.onLine === false;

        setCards((prev) =>
          prev.map((c) =>
            c.id === cardSnapshot.id
              ? {
                  ...c,
                  provider: activeProvider,
                  status: 'error',
                  error: isOffline
                    ? {
                        code: 'OFFLINE',
                        message: 'অফলাইন / ইন্টারনেট সংযোগ নেই',
                        debug:
                          err instanceof Error
                            ? `navigator.onLine === false: ${err.message}`
                            : 'navigator.onLine === false',
                      }
                    : {
                        code: 'NETWORK_ERROR',
                        message:
                          'সার্ভার থেকে উত্তর পাওয়া যায়নি বা সংযোগ বিচ্ছিন্ন হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন অথবা অন্য প্রোভাইডার দিয়ে স্ক্যান করুন।',
                        debug:
                          err instanceof Error ? err.message : 'Fetch failed',
                      },
                }
              : c
          )
        );
      } finally {
        abortControllersRef.current.delete(cardSnapshot.id);
      }
    },
    [padZero, provider]
  );

  const handleAddFiles = useCallback((files: File[]) => {
    const validFiles = files.filter((f) => f.type.startsWith('image/'));
    if (validFiles.length === 0) return;

    const nowIso = new Date().toISOString();
    const newItems: BatchCardItem[] = validFiles.map((file) => {
      const rawFileUrl = URL.createObjectURL(file);
      const orderIndex = nextOrderIndexRef.current;
      nextOrderIndexRef.current += 1;

      return {
        id: `card-${Date.now()}-${orderIndex}-${Math.random().toString(36).slice(2, 6)}`,
        orderIndex,
        fileName: file.name || `card-${orderIndex + 1}.jpg`,
        rawFileUrl,
        previewUrl: rawFileUrl,
        rotation: 0,
        cropArea: null,
        includeParentEnglish: false,
        status: 'queued',
        createdAt: nowIso,
      };
    });

    setCards((prev) => [...prev, ...newItems]);
  }, []);

  const handleToggleParentEnglish = useCallback((cardId: string) => {
    setCards((prev) =>
      prev.map((c) =>
        c.id === cardId && c.status === 'queued'
          ? { ...c, includeParentEnglish: !c.includeParentEnglish }
          : c
      )
    );
  }, []);

  const handleOpenStagingCrop = useCallback((cardId: string) => {
    const card = cardsRef.current.find((c) => c.id === cardId);
    if (!card || !card.rawFileUrl) return;
    setCropTarget({
      cardId: card.id,
      mode: 'staging',
      imageSrc: card.rawFileUrl,
      initialRotation: card.rotation ?? 0,
    });
  }, []);

  const handleOpenRescanCrop = useCallback((cardId: string) => {
    const card = cardsRef.current.find((c) => c.id === cardId);
    if (!card || !card.rawFileUrl) return;
    setCropTarget({
      cardId: card.id,
      mode: 'rescan',
      imageSrc: card.rawFileUrl,
      initialRotation: card.rotation ?? 0,
    });
  }, []);

  const handleCropReady = useCallback(
    async (
      processed: ProcessedImageResult,
      meta?: CropModalResultMeta
    ) => {
      if (!cropTarget) return;
      const target = cropTarget;
      setCropTarget(null);

      const thumbDataUrl = await createThumbnailDataUrl(processed.blob);
      const sizeKb = Math.max(1, Math.round(processed.sizeBytes / 1024));

      setCards((prev) =>
        prev.map((c) => {
          if (c.id !== target.cardId) return c;
          if (
            c.previewUrl?.startsWith('blob:') &&
            c.previewUrl !== c.rawFileUrl &&
            c.previewUrl !== processed.previewUrl
          ) {
            URL.revokeObjectURL(c.previewUrl);
          }
          return {
            ...c,
            processedResult: processed,
            previewUrl: processed.previewUrl,
            thumbnailDataUrl: thumbDataUrl || c.thumbnailDataUrl,
            sizeKb,
            width: processed.width,
            height: processed.height,
            rotation: meta?.rotation ?? c.rotation ?? 0,
            cropArea: meta?.cropArea ?? null,
          };
        })
      );

      if (target.mode === 'rescan') {
        const latest = cardsRef.current.find((c) => c.id === target.cardId);
        if (latest) {
          const updatedSnapshot: BatchCardItem = {
            ...latest,
            processedResult: processed,
            previewUrl: processed.previewUrl,
            thumbnailDataUrl: thumbDataUrl || latest.thumbnailDataUrl,
            sizeKb,
            width: processed.width,
            height: processed.height,
            rotation: meta?.rotation ?? latest.rotation ?? 0,
            cropArea: meta?.cropArea ?? null,
          };
          void executeScanForCard(
            updatedSnapshot,
            batchGenerationRef.current,
            {
              deepScan: false,
              processedOverride: processed,
            }
          );
        }
      }
    },
    [cropTarget, executeScanForCard]
  );

  const handleStartBatchScan = useCallback(async () => {
    const generation = batchGenerationRef.current;
    const queuedCards = [...cardsRef.current]
      .filter((c) => c.status === 'queued')
      .sort((a, b) => a.orderIndex - b.orderIndex);

    if (queuedCards.length === 0) return;

    await runWithConcurrency(queuedCards, 2, async (card) => {
      if (batchGenerationRef.current !== generation) return;
      const latest = cardsRef.current.find((c) => c.id === card.id);
      if (!latest || latest.status !== 'queued') return;
      await executeScanForCard(latest, generation, { deepScan: false });
    });
  }, [executeScanForCard]);

  const handleDeepRescan = useCallback(
    (cardId: string) => {
      const card = cardsRef.current.find((c) => c.id === cardId);
      if (!card) return;
      void executeScanForCard(card, batchGenerationRef.current, {
        deepScan: true,
      });
    },
    [executeScanForCard]
  );

  const handleRetryScan = useCallback(
    (cardId: string) => {
      const card = cardsRef.current.find((c) => c.id === cardId);
      if (!card) return;
      void executeScanForCard(card, batchGenerationRef.current, {
        deepScan: false,
      });
    },
    [executeScanForCard]
  );

  const handleRetryWithProvider = useCallback(
    (cardId: string, targetProvider: ScanProviderPreference) => {
      const card = cardsRef.current.find((c) => c.id === cardId);
      if (!card) return;
      void executeScanForCard(card, batchGenerationRef.current, {
        deepScan: false,
        providerOverride: targetProvider,
      });
    },
    [executeScanForCard]
  );

  const handleDeleteCard = useCallback((cardId: string) => {
    const ctrl = abortControllersRef.current.get(cardId);
    if (ctrl) {
      ctrl.abort();
      abortControllersRef.current.delete(cardId);
    }

    setCards((prev) => {
      const target = prev.find((c) => c.id === cardId);
      if (target) {
        revokeCardBlobUrls(target);
      }
      return prev.filter((c) => c.id !== cardId);
    });
  }, []);

  const handleChangeCardData = useCallback(
    (cardId: string, updated: ExtractedPersonData) => {
      setCards((prev) =>
        prev.map((c) => (c.id === cardId ? { ...c, data: updated } : c))
      );
    },
    []
  );

  const handleResetBatch = useCallback(() => {
    batchGenerationRef.current += 1;
    abortControllersRef.current.forEach((ctrl) => ctrl.abort());
    abortControllersRef.current.clear();
    cardsRef.current.forEach(revokeCardBlobUrls);
    nextOrderIndexRef.current = 0;
    setCropTarget(null);
    setBatchCopied(false);
    setCards([]);
    clearBatchStorage();
  }, []);

  const handleTogglePadZero = useCallback(() => {
    const nextPad = !padZero;
    setPadZero(nextPad);
    setCards((prev) =>
      prev.map((card) => {
        if (card.status !== 'done' || !card.data || !card.data.dob) {
          return card;
        }
        const reformattedDob = normalizeDob(card.data.dob, nextPad);
        const isBirthCert =
          card.data.documentType === 'BIRTH_CERT_DIGITAL' ||
          card.data.documentType === 'BIRTH_CERT_OLD';
        const nextBrcSegments = isBirthCert
          ? validateBirthRegNumber(
              card.data.idNumber,
              reformattedDob,
              card.data.documentType,
              card.data.unionName ?? ''
            )
          : card.data.brcSegments;
        return {
          ...card,
          data: {
            ...card.data,
            dob: reformattedDob,
            ...(nextBrcSegments ? { brcSegments: nextBrcSegments } : {}),
          },
        };
      })
    );
  }, [padZero]);

  const handleCopyBatchTsv = useCallback(async () => {
    const tsv = formatBatchTsv(cardsRef.current);
    if (!tsv) return;
    try {
      await navigator.clipboard.writeText(tsv);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = tsv;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate?.(40);
    }
    setBatchCopied(true);
    window.setTimeout(() => setBatchCopied(false), 2000);
  }, []);

  const handleRestoreHistoryItem = useCallback(
    (item: ScanHistoryItem) => {
      const includeParentEnglish = Boolean(
        item.data.fatherNameEnglish || item.data.motherNameEnglish
      );
      const migrated = normalizeExtractedData(item.data, {
        padZero,
        includeParentEnglish,
        skipBoxedReconcile: true,
      });

      const orderIndex = nextOrderIndexRef.current;
      nextOrderIndexRef.current += 1;

      const restoredCard: BatchCardItem = {
        id: `history-${Date.now()}-${orderIndex}`,
        orderIndex,
        fileName: 'হিস্ট্রি থেকে পুনরুদ্ধার',
        includeParentEnglish,
        status: 'done',
        data: migrated,
        createdAt: item.scannedAt,
      };

      setCards((prev) => [...prev, restoredCard]);
    },
    [padZero]
  );

  const orderedCards = useMemo(
    () => [...cards].sort((a, b) => a.orderIndex - b.orderIndex),
    [cards]
  );

  const serialMap = useMemo(() => {
    const map = new Map<string, number>();
    orderedCards.forEach((card, idx) => {
      map.set(card.id, idx + 1);
    });
    return map;
  }, [orderedCards]);

  const resultCards = useMemo(
    () =>
      orderedCards.filter(
        (c) => c.status === 'done' || c.status === 'error'
      ),
    [orderedCards]
  );

  const doneCards = useMemo(
    () =>
      orderedCards.filter(
        (c): c is BatchCardItem & { data: ExtractedPersonData } =>
          c.status === 'done' && Boolean(c.data)
      ),
    [orderedCards]
  );

  const familyMembers: FamilyMemberItem[] = useMemo(
    () =>
      doneCards.map((c) => ({
        id: c.id,
        addedAt: c.createdAt,
        data: c.data,
      })),
    [doneCards]
  );

  return (
    <div className="flex min-h-dvh flex-col bg-slate-50 dark:bg-slate-950">
      {pinRequired && !pinUnlocked && (
        <PinGate
          onUnlocked={() => {
            setPinUnlocked(true);
            setPinRequired(false);
          }}
        />
      )}

      {cropTarget && (
        <CropModal
          imageSrc={cropTarget.imageSrc}
          mode={cropTarget.mode}
          initialRotation={cropTarget.initialRotation}
          onCancel={() => setCropTarget(null)}
          onScanReady={handleCropReady}
        />
      )}

      <HistoryDrawer
        open={historyOpen}
        items={history}
        onClose={() => setHistoryOpen(false)}
        onSelect={handleRestoreHistoryItem}
        onDelete={(id) => {
          writeHistoryItems(history.filter((i) => i.id !== id));
        }}
        onClearAll={() => {
          writeHistoryItems([]);
        }}
      />

      <FamilyDrawer
        open={familyOpen}
        members={familyMembers}
        onClose={() => setFamilyOpen(false)}
        onSelect={(member) => {
          const el = document.getElementById(`member-${member.id}`);
          el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }}
        onRemove={handleDeleteCard}
        onClearFamily={handleResetBatch}
      />

      {/* Sticky Header */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur-md dark:border-slate-800 dark:bg-slate-950/95">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-2 px-3 py-2.5 sm:px-4">
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-2xs sm:h-10 sm:w-10">
              <ScanText className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-bold tracking-tight text-slate-900 sm:text-base dark:text-slate-100">
                BD DocScan Pro
              </h1>
              <p className="font-bangla truncate text-[11px] text-slate-500 dark:text-slate-400">
                ফ্যামিলি ব্যাচ OCR
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {/* Family Batch List Button */}
            <button
              type="button"
              onClick={() => setFamilyOpen(true)}
              aria-label="পরিবার তালিকা দেখুন"
              className="font-bangla relative flex min-h-[44px] items-center justify-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50/70 px-2.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300 dark:hover:bg-emerald-950/60"
            >
              <Users className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">পরিবার</span>
              <span className="font-mono-code rounded-full bg-emerald-600 px-1.5 py-0.2 text-[10px] font-bold text-white">
                {doneCards.length}
              </span>
            </button>

            {/* Date Format Toggle (04 vs 4) */}
            <button
              type="button"
              onClick={handleTogglePadZero}
              aria-label="তারিখের ফরম্যাট পরিবর্তন"
              title="তারিখের ফরম্যাট পরিবর্তন (13/04/2001 বনাম 13/4/2001)"
              className="font-mono-code flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-200 bg-slate-50 px-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 sm:px-2.5 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              {padZero ? '04' : '4'}
            </button>

            {/* History Drawer Button */}
            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              aria-label="হিস্ট্রি দেখুন"
              className="relative flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <History className="h-4 w-4" aria-hidden="true" />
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
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              {mounted && resolvedTheme === 'dark' ? (
                <Sun className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            {/* Quick Reset */}
            {cards.length > 0 && (
              <button
                type="button"
                onClick={handleResetBatch}
                aria-label="নতুন পরিবার শুরু করুন"
                title="নতুন পরিবার শুরু করুন"
                className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main
        className={`mx-auto w-full max-w-2xl flex-1 space-y-4 px-3 py-4 sm:px-4 sm:py-6 ${
          cards.length > 0 ? 'pb-28 sm:pb-24' : ''
        }`}
      >
        <CaptureZone
          onFilesSelected={handleAddFiles}
          hasCards={cards.length > 0}
        />

        {/* Mobile-safe OCR Provider Toggle */}
        <section
          aria-label="OCR প্রোভাইডার নির্বাচন"
          data-testid="provider-toggle"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-2xs dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Cpu
              className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
              aria-hidden="true"
            />
            <span className="font-bangla text-xs font-semibold text-slate-700 dark:text-slate-200">
              OCR ইঞ্জিন
            </span>
          </div>

          <div
            role="radiogroup"
            aria-label="OCR প্রোভাইডার"
            className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-700 dark:bg-slate-950"
          >
            {(
              [
                { id: 'auto', label: 'Auto' },
                { id: 'gemini', label: 'Gemini' },
                { id: 'sarvam', label: 'Sarvam' },
              ] as const
            ).map((opt) => {
              const active = provider === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  data-testid={`provider-option-${opt.id}`}
                  onClick={() => setProvider(opt.id)}
                  className={`font-mono-code min-h-[44px] rounded-lg px-3 text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-emerald-600 text-white shadow-2xs'
                      : 'text-slate-600 hover:bg-white/70 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </section>

        <StagingStrip
          cards={orderedCards}
          provider={provider}
          onToggleParentEnglish={handleToggleParentEnglish}
          onCropCard={handleOpenStagingCrop}
          onRemoveCard={handleDeleteCard}
          onStartBatchScan={handleStartBatchScan}
        />

        {resultCards.length > 0 && (
          <section
            aria-label="স্ক্যানকৃত পরিবারের সদস্যবৃন্দ"
            className="space-y-4"
          >
            {resultCards.map((card) => (
              <MemberResultBlock
                key={card.id}
                card={card}
                serialNumber={serialMap.get(card.id) ?? 1}
                padZero={padZero}
                onChangeData={handleChangeCardData}
                onCropAndRescan={handleOpenRescanCrop}
                onDeepRescan={handleDeepRescan}
                onRetryScan={handleRetryScan}
                onRetryWithProvider={handleRetryWithProvider}
                onDelete={handleDeleteCard}
              />
            ))}
          </section>
        )}

        <footer className="pb-2 pt-2 text-center font-bangla text-[11px] text-slate-400 dark:text-slate-500">
          v4.0 • Family Batch BD OCR
        </footer>
      </main>

      {/* Sticky Bottom Bar */}
      {cards.length > 0 && (
        <div
          data-testid="sticky-bottom-bar"
          className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 px-3 py-2.5 backdrop-blur-md dark:border-slate-800 dark:bg-slate-950/95"
        >
          <input
            ref={bottomFileInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            aria-label="আরও ছবি যোগ করুন"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []).filter((f) =>
                f.type.startsWith('image/')
              );
              if (files.length > 0) {
                handleAddFiles(files);
              }
              e.target.value = '';
            }}
          />

          <div className="mx-auto flex max-w-2xl flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => bottomFileInputRef.current?.click()}
              className="font-bangla flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100 sm:flex-none sm:px-3.5 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
            >
              <ImagePlus className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate">+ আরেকটি ছবি যোগ করুন</span>
            </button>

            <button
              type="button"
              onClick={handleCopyBatchTsv}
              disabled={doneCards.length === 0}
              className={`font-bangla flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-white transition-colors disabled:opacity-40 sm:text-sm ${
                batchCopied
                  ? 'bg-emerald-700'
                  : 'bg-emerald-600 hover:bg-emerald-700'
              }`}
            >
              {batchCopied ? (
                <>
                  <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">✓ পুরো পরিবার কপি হয়েছে</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">
                    পুরো পরিবার কপি TSV
                    {doneCards.length > 0
                      ? ` (${toBanglaDigits(doneCards.length)})`
                      : ''}
                  </span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleResetBatch}
              className="font-bangla flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-100 sm:w-auto dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300 dark:hover:bg-rose-950/60"
            >
              <RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" />
              নতুন পরিবার শুরু করুন
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
