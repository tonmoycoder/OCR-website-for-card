'use client';

import { Crop, Cpu, Languages, Loader2, Play, Trash2 } from 'lucide-react';
import {
  toBanglaDigits,
  type BatchCardItem,
  type BatchCardStatus,
} from '@/lib/batch-queue';
import type { ScanProviderPreference } from '@/lib/vision-engine';

interface StagingStripProps {
  cards: readonly BatchCardItem[];
  provider?: ScanProviderPreference;
  onToggleParentEnglish: (cardId: string) => void;
  onCropCard: (cardId: string) => void;
  onRemoveCard: (cardId: string) => void;
  onStartBatchScan: () => void;
}

const PROVIDER_LABEL: Record<ScanProviderPreference, string> = {
  auto: 'Auto (Gemini → Sarvam)',
  gemini: 'Gemini',
  sarvam: 'Sarvam AI',
};

const STATUS_BADGE: Record<
  BatchCardStatus,
  { label: string; style: string }
> = {
  queued: {
    label: 'অপেক্ষমাণ',
    style:
      'border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
  },
  compressing: {
    label: 'কম্প্রেস হচ্ছে...',
    style:
      'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300',
  },
  scanning: {
    label: 'স্ক্যান চলছে...',
    style:
      'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300',
  },
  done: {
    label: 'সম্পন্ন',
    style:
      'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300',
  },
  error: {
    label: 'ত্রুটি',
    style:
      'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300',
  },
};

export function StagingStrip({
  cards,
  provider = 'auto',
  onToggleParentEnglish,
  onCropCard,
  onRemoveCard,
  onStartBatchScan,
}: StagingStripProps) {
  const orderedCards = [...cards].sort((a, b) => a.orderIndex - b.orderIndex);
  const serialMap = new Map<string, number>();
  orderedCards.forEach((card, idx) => {
    serialMap.set(card.id, idx + 1);
  });

  const activeCards = orderedCards.filter(
    (card) =>
      card.status === 'queued' ||
      card.status === 'compressing' ||
      card.status === 'scanning'
  );

  const queuedCount = activeCards.filter((c) => c.status === 'queued').length;
  const scanningCount = activeCards.filter(
    (c) => c.status === 'compressing' || c.status === 'scanning'
  ).length;

  if (queuedCount === 0 && scanningCount === 0) {
    return null;
  }

  return (
    <section
      aria-label="অপেক্ষমাণ কার্ড কিউ"
      data-testid="staging-strip"
      className="space-y-3 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs sm:p-4 dark:border-slate-800 dark:bg-slate-900"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-bangla text-sm font-bold text-slate-900 dark:text-slate-100">
              স্ক্যান কিউ ({toBanglaDigits(activeCards.length)}টি কার্ড)
            </h2>
            <span className="font-mono-code inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
              <Cpu className="h-3 w-3 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              {PROVIDER_LABEL[provider]}
            </span>
          </div>
          <p className="font-bangla text-xs text-slate-500 dark:text-slate-400">
            প্রতিটি কার্ডের পিতা-মাতার ইংরেজি প্রয়োজন হলে চালু করুন, তারপর স্ক্যান শুরু করুন
          </p>
        </div>

        {queuedCount > 0 && (
          <button
            type="button"
            onClick={onStartBatchScan}
            disabled={scanningCount > 0}
            className="font-bangla inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-emerald-700 active:scale-[0.99] disabled:opacity-60 sm:w-auto"
          >
            {scanningCount > 0 ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="h-4 w-4 fill-current" aria-hidden="true" />
            )}
            সব স্ক্যান করুন ({queuedCount}টি কার্ড)
          </button>
        )}
      </div>

      <div className="space-y-2.5">
        {activeCards.map((card) => {
          const serialNum = serialMap.get(card.id) ?? 1;
          const badge = STATUS_BADGE[card.status];
          const isBusy =
            card.status === 'compressing' || card.status === 'scanning';
          const thumbSrc = card.processedResult?.previewUrl ?? card.previewUrl;

          return (
            <div
              key={card.id}
              data-testid={`staging-card-${card.id}`}
              className="flex flex-col gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-950/60"
            >
              <div className="flex min-w-0 items-center gap-3">
                {thumbSrc ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={thumbSrc}
                    alt={`সদস্য #${toBanglaDigits(serialNum)} প্রিভিউ`}
                    width={56}
                    height={44}
                    className="h-11 w-14 shrink-0 rounded-lg border border-slate-200 object-cover dark:border-slate-700"
                  />
                ) : (
                  <div className="flex h-11 w-14 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-100 text-[10px] text-slate-400 dark:border-slate-700 dark:bg-slate-800">
                    ছবি
                  </div>
                )}

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-bangla rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                      সদস্য #{toBanglaDigits(serialNum)}
                    </span>
                    <span
                      className={`font-bangla inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${badge.style}`}
                    >
                      {isBusy && (
                        <Loader2
                          className="h-3 w-3 animate-spin"
                          aria-hidden="true"
                        />
                      )}
                      {badge.label}
                    </span>
                    {card.processedResult && (
                      <span className="font-bangla rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-medium text-sky-700 dark:bg-sky-950/60 dark:text-sky-300">
                        ক্রপ সেভড
                      </span>
                    )}
                  </div>
                  <p className="truncate text-xs text-slate-600 dark:text-slate-400">
                    {card.fileName || `card-${serialNum}.jpg`}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-end">
                <button
                  type="button"
                  role="switch"
                  aria-checked={card.includeParentEnglish}
                  aria-label={`সদস্য #${toBanglaDigits(serialNum)} পিতা-মাতার ইংরেজি`}
                  disabled={isBusy}
                  onClick={() => onToggleParentEnglish(card.id)}
                  className={`font-bangla flex min-h-[44px] items-center gap-2 rounded-xl border px-2.5 text-xs font-medium transition-colors disabled:opacity-50 ${
                    card.includeParentEnglish
                      ? 'border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-800 dark:bg-sky-950/50 dark:text-sky-200'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  <Languages className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>পিতা-মাতার ইংরেজি</span>
                  <span
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                      card.includeParentEnglish
                        ? 'bg-sky-600'
                        : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                        card.includeParentEnglish
                          ? 'translate-x-4.5'
                          : 'translate-x-1'
                      }`}
                    />
                  </span>
                </button>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={isBusy || !card.rawFileUrl}
                    onClick={() => onCropCard(card.id)}
                    aria-label={`সদস্য #${toBanglaDigits(serialNum)} ক্রপ করুন`}
                    className="font-bangla inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <Crop className="h-3.5 w-3.5" aria-hidden="true" />
                    ক্রপ
                  </button>

                  <button
                    type="button"
                    onClick={() => onRemoveCard(card.id)}
                    aria-label={`সদস্য #${toBanglaDigits(serialNum)} বাদ দিন`}
                    className="font-bangla inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50/70 px-3 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300 dark:hover:bg-rose-950/60"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    বাদ দিন
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
