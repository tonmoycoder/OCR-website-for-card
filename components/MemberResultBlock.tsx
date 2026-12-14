'use client';

import { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Crop,
  RefreshCw,
  ScanSearch,
  Sparkles,
  Trash2,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  formatEnglishUpper,
  validateBirthRegNumber,
} from '@/lib/bd-brc-validator';
import {
  applyBegampurManualAssist,
  sanitizeTsvCell,
  toBanglaDigits,
  type BatchCardItem,
} from '@/lib/batch-queue';
import { detect48DigitMismatch } from '@/lib/bn-digit-guard';
import {
  apply48MismatchFix,
  normalizeExtractedData,
  type ExtractedPersonData,
} from '@/lib/normalize-bd-doc';
import {
  computeAgeFromDob,
  transliterateBanglaNameToEnglish,
} from '@/lib/transliterate';
import type { ScanProviderPreference } from '@/lib/vision-engine';

interface MemberResultBlockProps {
  card: BatchCardItem;
  serialNumber: number;
  padZero: boolean;
  onChangeData: (cardId: string, updated: ExtractedPersonData) => void;
  onCropAndRescan: (cardId: string) => void;
  onDeepRescan: (cardId: string) => void;
  onRetryScan: (cardId: string) => void;
  onRetryWithProvider?: (
    cardId: string,
    provider: ScanProviderPreference
  ) => void;
  onDelete: (cardId: string) => void;
}

type EditableFieldKey =
  | 'banglaName'
  | 'englishName'
  | 'fatherNameBangla'
  | 'fatherNameEnglish'
  | 'motherNameBangla'
  | 'motherNameEnglish'
  | 'dob'
  | 'idNumber';

const DOC_BADGE: Record<
  ExtractedPersonData['documentType'],
  { label: string; shortLabel: string; style: string }
> = {
  NID: {
    label: 'NID',
    shortLabel: 'NID',
    style:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800',
  },
  BIRTH_CERT_DIGITAL: {
    label: 'ডিজিটাল জন্ম নিবন্ধন',
    shortLabel: 'জন্ম সনদ',
    style:
      'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800',
  },
  BIRTH_CERT_OLD: {
    label: 'পুরোনো বাংলা জন্ম নিবন্ধন',
    shortLabel: 'পুরোনো জন্ম সনদ',
    style:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800',
  },
  UNKNOWN: {
    label: 'অন্যান্য ডকুমেন্ট',
    shortLabel: 'ডকুমেন্ট',
    style:
      'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  },
};

function formatProviderLabel(
  providerUsed?: NonNullable<BatchCardItem['meta']>['providerUsed'],
  fallbackUsed?: boolean
): string {
  const base =
    providerUsed === 'sarvam'
      ? 'Sarvam'
      : providerUsed === 'gemini'
        ? 'Gemini'
        : providerUsed === 'cloud-vision'
          ? 'Cloud Vision'
          : providerUsed === 'openrouter'
            ? 'OpenRouter'
            : providerUsed === 'ocr-space'
              ? 'OCR.space'
              : providerUsed === 'fallback'
                ? 'Fallback'
                : 'Gemini';
  return fallbackUsed ? `${base} (fallback)` : base;
}

export function MemberResultBlock({
  card,
  serialNumber,
  padZero,
  onChangeData,
  onCropAndRescan,
  onDeepRescan,
  onRetryScan,
  onRetryWithProvider,
  onDelete,
}: MemberResultBlockProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [copiedTracker, setCopiedTracker] = useState<Record<string, boolean>>({});
  const [dismissedWarnings, setDismissedWarnings] = useState(false);
  const [showJson, setShowJson] = useState(false);
  const [showErrorDebug, setShowErrorDebug] = useState(false);
  const [copyAllMode, setCopyAllMode] = useState<'tsv' | 'lines'>('tsv');
  const [revealedParentEnglish, setRevealedParentEnglish] = useState(false);
  const [zoomOpen, setZoomOpen] = useState(false);

  const thumbUrl =
    card.previewUrl || card.thumbnailDataUrl || card.rawFileUrl || '';
  const zoomSrc = card.rawFileUrl || thumbUrl;
  const serialBangla = toBanglaDigits(serialNumber);

  useEffect(() => {
    if (!zoomOpen) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setZoomOpen(false);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [zoomOpen]);

  // Error Card Block
  if (card.status === 'error') {
    const err = card.error;
    const httpStatus = err?.httpStatus ?? err?.status;
    const canRetryImage = Boolean(card.rawFileUrl || card.processedResult);
    const debugLines: string[] = err
      ? [
          `code: ${err.code}`,
          `httpStatus: ${httpStatus ?? 'n/a'}`,
          ...(err.debugInfo
            ? [
                `providersTried: ${err.debugInfo.providersTried.join(', ') || 'none'}`,
                `keysTried: ${err.debugInfo.keysTried.join(', ') || 'none'}`,
                ...(err.debugInfo.errors.length > 0
                  ? [
                      'errors:',
                      ...err.debugInfo.errors.map(
                        (e, idx) =>
                          `  ${idx + 1}. [${e.provider}${e.model ? `/${e.model}` : ''}${e.keyLabel ? ` ${e.keyLabel}` : ''}] status=${e.httpStatus ?? 'n/a'}${e.latencyMs !== undefined ? ` (${e.latencyMs}ms)` : ''}: ${e.detail}`
                      ),
                    ]
                  : []),
              ]
            : []),
          `detail: ${err.debug}`,
        ]
      : [];

    return (
      <article
        id={`member-${card.id}`}
        data-testid={`member-error-${card.id}`}
        className="space-y-3 rounded-2xl border border-rose-200 bg-rose-50/90 p-4 text-rose-950 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-100"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            {thumbUrl && (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={thumbUrl}
                alt={`সদস্য #${serialBangla}`}
                width={48}
                height={36}
                className="h-9 w-12 shrink-0 rounded-lg border border-rose-200 object-cover dark:border-rose-800"
              />
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-bangla rounded-md bg-rose-200/80 px-2 py-0.5 text-xs font-bold text-rose-950 dark:bg-rose-900/70 dark:text-rose-100">
                  সদস্য #{serialBangla}
                </span>
                {err?.code && (
                  <span className="font-mono-code rounded bg-rose-200/70 px-1.5 py-0.5 text-[11px] font-bold text-rose-900 dark:bg-rose-900/60 dark:text-rose-200">
                    {err.code}
                  </span>
                )}
                {httpStatus !== undefined && (
                  <span
                    data-testid="error-http-status"
                    className="font-mono-code rounded bg-rose-200/70 px-1.5 py-0.5 text-[11px] font-bold text-rose-900 dark:bg-rose-900/60 dark:text-rose-200"
                  >
                    HTTP {httpStatus}
                  </span>
                )}
              </div>
              {card.fileName && (
                <p className="truncate text-xs text-rose-800/80 dark:text-rose-200/80">
                  {card.fileName}
                </p>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-start gap-2.5" role="alert">
          <AlertCircle
            className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400"
            aria-hidden="true"
          />
          <p className="font-bangla text-sm font-semibold leading-relaxed">
            {err?.message || 'ডকুমেন্টটি স্ক্যান করা যায়নি।'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onRetryScan(card.id)}
            disabled={!canRetryImage}
            className="font-bangla inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-rose-700 disabled:opacity-50"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            আবার চেষ্টা করুন
          </button>

          <button
            type="button"
            onClick={() => onDeepRescan(card.id)}
            disabled={!canRetryImage}
            className="font-bangla inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-sky-300 bg-sky-50 px-3.5 text-xs font-semibold text-sky-900 transition-colors hover:bg-sky-100 disabled:opacity-50 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-200 dark:hover:bg-sky-950"
          >
            <ScanSearch className="h-4 w-4" aria-hidden="true" />
            গভীর স্ক্যান
          </button>

          {onRetryWithProvider && card.provider !== 'sarvam' && (
            <button
              type="button"
              onClick={() => onRetryWithProvider(card.id, 'sarvam')}
              disabled={!canRetryImage}
              className="font-bangla inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 text-xs font-semibold text-emerald-900 transition-colors hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200 dark:hover:bg-emerald-950"
            >
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              Sarvam দিয়ে স্ক্যান
            </button>
          )}

          {onRetryWithProvider && card.provider !== 'gemini' && (
            <button
              type="button"
              onClick={() => onRetryWithProvider(card.id, 'gemini')}
              disabled={!canRetryImage}
              className="font-bangla inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-indigo-300 bg-indigo-50 px-3.5 text-xs font-semibold text-indigo-900 transition-colors hover:bg-indigo-100 disabled:opacity-50 dark:border-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-200 dark:hover:bg-indigo-950"
            >
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              Gemini দিয়ে স্ক্যান
            </button>
          )}

          {card.rawFileUrl && (
            <button
              type="button"
              onClick={() => onCropAndRescan(card.id)}
              className="font-bangla inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3.5 text-xs font-semibold text-rose-900 transition-colors hover:bg-rose-100 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-200 dark:hover:bg-rose-950/60"
            >
              <Crop className="h-4 w-4" aria-hidden="true" />
              ক্রপ ও রিস্ক্যান
            </button>
          )}

          <button
            type="button"
            onClick={() => onDelete(card.id)}
            className="font-bangla inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3.5 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-100 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-300 dark:hover:bg-rose-950/60"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            মুছে ফেলুন
          </button>
        </div>

        {err && (
          <div className="border-t border-rose-200/80 pt-2 dark:border-rose-900/60">
            <button
              type="button"
              onClick={() => setShowErrorDebug((s) => !s)}
              className="font-bangla inline-flex min-h-[44px] items-center gap-1.5 text-xs font-medium text-rose-800 hover:underline dark:text-rose-300"
            >
              টেকনিক্যাল ডিবাগ তথ্য
              {showErrorDebug ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
            {showErrorDebug && (
              <pre
                data-testid="error-debug-details"
                className="font-mono-code mt-1.5 whitespace-pre-wrap break-all rounded-lg border border-rose-200 bg-white/80 p-2.5 text-[11px] text-rose-950 dark:border-rose-900/60 dark:bg-slate-950/70 dark:text-rose-200"
              >
                {debugLines.join('\n')}
              </pre>
            )}
          </div>
        )}
      </article>
    );
  }

  if (card.status !== 'done' || !card.data) {
    return null;
  }

  const data = card.data;
  const hasParentEnglishData = Boolean(
    data.fatherNameEnglish || data.motherNameEnglish
  );
  const showParentEnglish = Boolean(
    card.includeParentEnglish || revealedParentEnglish || hasParentEnglishData
  );

  async function copyValue(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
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
    setCopiedKey(key);
    if (key !== '__all__') {
      setCopiedTracker((prev) => ({ ...prev, [key]: true }));
    }
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1500);
  }

  function handleFieldChange(field: EditableFieldKey, value: string) {
    const isEnglishField =
      field === 'englishName' ||
      field === 'fatherNameEnglish' ||
      field === 'motherNameEnglish';
    const nextValue = isEnglishField ? value.toUpperCase() : value;

    if (field === 'idNumber') {
      const updated = normalizeExtractedData(
        {
          ...data,
          idNumber: nextValue,
          boxedDigitsSpaced: undefined,
        },
        {
          padZero,
          includeParentEnglish: showParentEnglish,
          skipBoxedReconcile: true,
        }
      );
      onChangeData(card.id, updated);
      return;
    }

    const next: ExtractedPersonData = {
      ...data,
      [field]: nextValue,
    };
    if (field === 'banglaName' && data.isBanglaNameGenerated) {
      next.isBanglaNameGenerated = false;
    }
    if (field === 'fatherNameBangla' && data.isFatherBanglaGenerated) {
      next.isFatherBanglaGenerated = false;
    }
    if (field === 'motherNameBangla' && data.isMotherBanglaGenerated) {
      next.isMotherBanglaGenerated = false;
    }
    if (field === 'englishName' && data.isEnglishNameGenerated) {
      next.isEnglishNameGenerated = false;
    }
    if (field === 'fatherNameEnglish' && data.isFatherEnglishGenerated) {
      next.isFatherEnglishGenerated = false;
    }
    if (field === 'motherNameEnglish' && data.isMotherEnglishGenerated) {
      next.isMotherEnglishGenerated = false;
    }
    if (field === 'dob') {
      if (
        data.documentType === 'BIRTH_CERT_DIGITAL' ||
        data.documentType === 'BIRTH_CERT_OLD'
      ) {
        next.brcSegments = validateBirthRegNumber(
          data.idNumber,
          nextValue,
          data.documentType,
          data.unionName ?? ''
        );
      }
      const prev48Reason = data.digit48Check?.reason;
      const next48Check = detect48DigitMismatch({
        dob: nextValue,
        dobInWords: data.dobInWords,
        idNumber: data.idNumber,
        documentType: data.documentType,
      });
      next.digit48Check = next48Check;
      const filteredWarnings = prev48Reason
        ? data.warnings.filter((w) => w !== prev48Reason)
        : [...data.warnings];
      if (
        next48Check.hasMismatch &&
        next48Check.reason &&
        !filteredWarnings.includes(next48Check.reason)
      ) {
        filteredWarnings.push(next48Check.reason);
      }
      next.warnings = filteredWarnings;
    }
    onChangeData(card.id, next);
  }

  function refreshEnglishFromBangla(
    bnValue: string,
    enField: 'englishName' | 'fatherNameEnglish' | 'motherNameEnglish',
    flagField:
      | 'isEnglishNameGenerated'
      | 'isFatherEnglishGenerated'
      | 'isMotherEnglishGenerated'
  ) {
    const translated = formatEnglishUpper(
      transliterateBanglaNameToEnglish(bnValue)
    );
    if (!translated) return;
    onChangeData(card.id, {
      ...data,
      [enField]: translated,
      [flagField]: true,
    });
  }

  function handleRevealParentEnglishZeroApi() {
    const fatherEn =
      data.fatherNameEnglish ||
      (data.fatherNameBangla
        ? formatEnglishUpper(
            transliterateBanglaNameToEnglish(data.fatherNameBangla)
          )
        : '');
    const motherEn =
      data.motherNameEnglish ||
      (data.motherNameBangla
        ? formatEnglishUpper(
            transliterateBanglaNameToEnglish(data.motherNameBangla)
          )
        : '');

    setRevealedParentEnglish(true);
    onChangeData(card.id, {
      ...data,
      fatherNameEnglish: fatherEn,
      isFatherEnglishGenerated: data.fatherNameEnglish
        ? data.isFatherEnglishGenerated
        : Boolean(fatherEn),
      motherNameEnglish: motherEn,
      isMotherEnglishGenerated: data.motherNameEnglish
        ? data.isMotherEnglishGenerated
        : Boolean(motherEn),
    });
  }

  function handleApplyBegampurAssist() {
    const updated = applyBegampurManualAssist(data, {
      padZero,
      includeParentEnglish: showParentEnglish,
    });
    onChangeData(card.id, updated);
  }

  function handleApply48MismatchFix() {
    const updated = apply48MismatchFix(data, {
      padZero,
      includeParentEnglish: showParentEnglish,
    });
    onChangeData(card.id, updated);
  }

  function handleCopyCardAll() {
    const payload =
      copyAllMode === 'tsv'
        ? (showParentEnglish
            ? [
                data.banglaName,
                data.englishName,
                data.fatherNameBangla,
                data.fatherNameEnglish,
                data.motherNameBangla,
                data.motherNameEnglish,
                data.dob,
                data.idNumber,
              ]
            : [
                data.banglaName,
                data.englishName,
                data.fatherNameBangla,
                data.motherNameBangla,
                data.dob,
                data.idNumber,
              ]
          )
            .map(sanitizeTsvCell)
            .join('\t')
        : (showParentEnglish
            ? [
                `নাম (বাংলা): ${data.banglaName}`,
                `Name (English): ${data.englishName}`,
                `পিতার নাম (বাংলা): ${data.fatherNameBangla}`,
                `Father's Name (English): ${data.fatherNameEnglish}`,
                `মাতার নাম (বাংলা): ${data.motherNameBangla}`,
                `Mother's Name (English): ${data.motherNameEnglish}`,
                `জন্ম তারিখ: ${data.dob}`,
                `NID / জন্ম নিবন্ধন নম্বর: ${data.idNumber}`,
              ]
            : [
                `নাম (বাংলা): ${data.banglaName}`,
                `Name (English): ${data.englishName}`,
                `পিতার নাম (বাংলা): ${data.fatherNameBangla}`,
                `মাতার নাম (বাংলা): ${data.motherNameBangla}`,
                `জন্ম তারিখ: ${data.dob}`,
                `NID / জন্ম নিবন্ধন নম্বর: ${data.idNumber}`,
              ]
          ).join('\n');

    void copyValue('__all__', payload);
  }

  const badge = DOC_BADGE[data.documentType] ?? DOC_BADGE.UNKNOWN;
  const digitCount = data.idNumber.replace(/[^0-9]/g, '').length;
  const ageYears = computeAgeFromDob(data.dob);
  const isBirthCert =
    data.documentType === 'BIRTH_CERT_DIGITAL' ||
    data.documentType === 'BIRTH_CERT_OLD';
  const liveBrcSegments = isBirthCert
    ? validateBirthRegNumber(
        data.idNumber,
        data.dob,
        data.documentType,
        data.unionName ?? ''
      )
    : null;
  const mentionsBegampur = /বেগমপুর|begampur|begunbari/i.test(
    data.unionName ?? ''
  );

  const showBegampurAssist = Boolean(
    isBirthCert &&
      liveBrcSegments &&
      (liveBrcSegments.needsCheck ||
        (liveBrcSegments.isSeventeenDigit &&
          (!liveBrcSegments.isBegampurCode ||
            liveBrcSegments.yearOk === false)))
  );

  const groups: Array<{
    groupTitle: string;
    items: Array<{
      key: EditableFieldKey;
      label: string;
      placeholder: string;
      mono?: boolean;
      extra?: React.ReactNode;
      footer?: React.ReactNode;
    }>;
  }> = [
    {
      groupTitle: 'ব্যক্তির তথ্য',
      items: [
        {
          key: 'banglaName',
          label: 'নাম (বাংলা)',
          placeholder: 'বাংলা নাম লিখুন',
          extra: data.isBanglaNameGenerated ? (
            <span className="font-bangla inline-flex items-center rounded-full border border-sky-300 bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-800 dark:border-sky-700/70 dark:bg-sky-950/60 dark:text-sky-300">
              Auto Bangla
            </span>
          ) : null,
        },
        {
          key: 'englishName',
          label: 'NAME (ENGLISH)',
          placeholder: 'ENGLISH NAME (ALL CAPS)',
          extra: (
            <div className="flex flex-wrap items-center gap-1.5">
              {data.isEnglishNameGenerated && (
                <span className="font-bangla inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:border-amber-700/70 dark:bg-amber-950/60 dark:text-amber-300">
                  Auto English
                </span>
              )}
              {data.banglaName && (
                <button
                  type="button"
                  onClick={() =>
                    refreshEnglishFromBangla(
                      data.banglaName,
                      'englishName',
                      'isEnglishNameGenerated'
                    )
                  }
                  title="বাংলা নাম থেকে ইংরেজি বানান আপডেট করুন"
                  className="font-bangla inline-flex min-h-[28px] items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/50"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  ইংরেজি আপডেট
                </button>
              )}
            </div>
          ),
        },
      ],
    },
    {
      groupTitle: 'পিতার তথ্য',
      items: [
        {
          key: 'fatherNameBangla',
          label: 'পিতার নাম (বাংলা)',
          placeholder: 'পিতার বাংলা নাম',
          extra: data.isFatherBanglaGenerated ? (
            <span className="font-bangla inline-flex items-center rounded-full border border-sky-300 bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-800 dark:border-sky-700/70 dark:bg-sky-950/60 dark:text-sky-300">
              Auto Bangla
            </span>
          ) : null,
        },
        ...(showParentEnglish
          ? [
              {
                key: 'fatherNameEnglish' as const,
                label: "FATHER'S NAME (ENGLISH)",
                placeholder: "FATHER'S NAME (ALL CAPS)",
                extra: (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {data.isFatherEnglishGenerated && (
                      <span className="font-bangla inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:border-amber-700/70 dark:bg-amber-950/60 dark:text-amber-300">
                        Auto English
                      </span>
                    )}
                    {data.fatherNameBangla && (
                      <button
                        type="button"
                        onClick={() =>
                          refreshEnglishFromBangla(
                            data.fatherNameBangla,
                            'fatherNameEnglish',
                            'isFatherEnglishGenerated'
                          )
                        }
                        title="পিতার বাংলা নাম থেকে ইংরেজি আপডেট করুন"
                        className="font-bangla inline-flex min-h-[28px] items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/50"
                      >
                        <RefreshCw className="h-3 w-3" aria-hidden="true" />
                        ইংরেজি আপডেট
                      </button>
                    )}
                  </div>
                ),
              },
            ]
          : []),
      ],
    },
    {
      groupTitle: 'মাতার তথ্য',
      items: [
        {
          key: 'motherNameBangla',
          label: 'মাতার নাম (বাংলা)',
          placeholder: 'মাতার বাংলা নাম',
          extra: data.isMotherBanglaGenerated ? (
            <span className="font-bangla inline-flex items-center rounded-full border border-sky-300 bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-800 dark:border-sky-700/70 dark:bg-sky-950/60 dark:text-sky-300">
              Auto Bangla
            </span>
          ) : null,
        },
        ...(showParentEnglish
          ? [
              {
                key: 'motherNameEnglish' as const,
                label: "MOTHER'S NAME (ENGLISH)",
                placeholder: "MOTHER'S NAME (ALL CAPS)",
                extra: (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {data.isMotherEnglishGenerated && (
                      <span className="font-bangla inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:border-amber-700/70 dark:bg-amber-950/60 dark:text-amber-300">
                        Auto English
                      </span>
                    )}
                    {data.motherNameBangla && (
                      <button
                        type="button"
                        onClick={() =>
                          refreshEnglishFromBangla(
                            data.motherNameBangla,
                            'motherNameEnglish',
                            'isMotherEnglishGenerated'
                          )
                        }
                        title="মাতার বাংলা নাম থেকে ইংরেজি আপডেট করুন"
                        className="font-bangla inline-flex min-h-[28px] items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/50"
                      >
                        <RefreshCw className="h-3 w-3" aria-hidden="true" />
                        ইংরেজি আপডেট
                      </button>
                    )}
                  </div>
                ),
              },
            ]
          : []),
      ],
    },
    {
      groupTitle: 'পরিচয় ও জন্ম তথ্য',
      items: [
        {
          key: 'dob',
          label: 'জন্ম তারিখ (DD/MM/YYYY)',
          placeholder: 'DD/MM/YYYY',
          mono: true,
          extra:
            ageYears !== null ? (
              <span className="font-bangla inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                বয়স: {ageYears} বছর
              </span>
            ) : null,
        },
        {
          key: 'idNumber',
          label: 'NID / জন্ম নিবন্ধন নম্বর',
          placeholder: 'সংখ্যা লিখুন',
          mono: true,
          extra: (
            <span className="font-mono-code inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              {digitCount} digits
            </span>
          ),
          footer:
            isBirthCert && liveBrcSegments ? (
              <div className="mt-1.5 space-y-1.5">
                {liveBrcSegments.isSeventeenDigit && (
                  <div
                    data-testid="brc-segment-chips"
                    className="font-bangla flex flex-wrap items-center gap-1.5 text-[11px]"
                  >
                    <span
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium ${
                        liveBrcSegments.yearOk === true
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300'
                          : liveBrcSegments.yearOk === false
                            ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700/70 dark:bg-amber-950/50 dark:text-amber-300'
                            : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      সাল:{' '}
                      <span className="font-mono-code font-semibold">
                        {liveBrcSegments.yearPart}
                      </span>
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium ${
                        liveBrcSegments.isBegampurCode
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300'
                          : mentionsBegampur
                            ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700/70 dark:bg-amber-950/50 dark:text-amber-300'
                            : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      ইউনিয়ন:{' '}
                      <span className="font-mono-code font-semibold">
                        {liveBrcSegments.geoCodePart}
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                      সিরিয়াল:{' '}
                      <span className="font-mono-code font-semibold">
                        {liveBrcSegments.serialPart}
                      </span>
                    </span>
                  </div>
                )}

                {showBegampurAssist && (
                  <button
                    type="button"
                    onClick={handleApplyBegampurAssist}
                    className="font-bangla inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200 dark:hover:bg-amber-950/70"
                  >
                    <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    সাল + ১৮১২৩২৩ বসিয়ে মিলান
                  </button>
                )}
              </div>
            ) : null,
        },
      ],
    },
  ];

  const copiedCount = Object.values(copiedTracker).filter(Boolean).length;
  const totalFieldCount = showParentEnglish ? 8 : 6;

  return (
    <article
      id={`member-${card.id}`}
      data-testid={`member-result-${card.id}`}
      className="space-y-3.5 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs sm:p-4 dark:border-slate-800 dark:bg-slate-900"
    >
      {/* Thumbnail Zoom Modal */}
      {zoomOpen && zoomSrc && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center overscroll-contain bg-slate-950/85 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label={`সদস্য #${serialBangla} কার্ডের বড় ছবি`}
          onClick={() => setZoomOpen(false)}
        >
          <div
            className="relative flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2.5">
              <span className="font-bangla text-sm font-semibold text-white">
                সদস্য #{serialBangla} — {data.banglaName || data.englishName || badge.label}
              </span>
              <button
                type="button"
                onClick={() => setZoomOpen(false)}
                aria-label="জুম বন্ধ করুন"
                className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <div className="flex flex-1 items-center justify-center overflow-auto bg-slate-950 p-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={zoomSrc}
                alt={`সদস্য #${serialBangla} সম্পূর্ণ কার্ড`}
                className="max-h-[75dvh] w-auto max-w-full rounded-lg object-contain"
              />
            </div>
          </div>
        </div>
      )}

      {/* Member Card Header */}
      <div className="space-y-2.5 border-b border-slate-100 pb-3 dark:border-slate-800">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            {thumbUrl ? (
              <button
                type="button"
                onClick={() => setZoomOpen(true)}
                aria-label={`সদস্য #${serialBangla} ছবি বড় করে দেখুন`}
                className="group relative flex h-11 w-14 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:border-slate-700 dark:bg-slate-800"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={thumbUrl}
                  alt={`সদস্য #${serialBangla} থাম্বনেইল`}
                  width={56}
                  height={44}
                  className="h-full w-full object-cover"
                />
                <span className="absolute inset-0 flex items-center justify-center bg-slate-950/35 opacity-0 transition-opacity group-hover:opacity-100">
                  <ZoomIn className="h-4 w-4 text-white" aria-hidden="true" />
                </span>
              </button>
            ) : null}

            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-bangla inline-flex items-center rounded-md bg-emerald-600 px-2 py-0.5 text-xs font-bold text-white">
                  সদস্য #{serialBangla}
                </span>
                <span
                  className={`font-bangla inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${badge.style}`}
                >
                  {badge.label}
                </span>
                {card.meta && (
                  <span
                    data-testid="card-provider-badge"
                    className={`font-mono-code inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      card.meta.deepScan
                        ? 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300'
                        : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                    }`}
                  >
                    {(card.meta.elapsedMs / 1000).toFixed(1)}s •{' '}
                    {formatProviderLabel(
                      card.meta.providerUsed,
                      card.meta.fallbackUsed
                    )}
                    {card.meta.modelUsed ? ` • ${card.meta.modelUsed}` : ''}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-bangla">
                  {copiedCount}/{totalFieldCount} কপি করা হয়েছে
                </span>
                {card.sizeKb && card.width && card.height && (
                  <span className="font-mono-code text-[11px]">
                    • {card.sizeKb} KB • {card.width}×{card.height}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Member Actions */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!card.rawFileUrl}
            onClick={() => onCropAndRescan(card.id)}
            title={
              card.rawFileUrl
                ? 'ছবি ক্রপ করে আবার স্ক্যান করুন'
                : 'রিলোডের পর পুনরায় ছবি আপলোড করে ক্রপ করুন'
            }
            className="font-bangla inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Crop className="h-3.5 w-3.5" aria-hidden="true" />
            ক্রপ ও রিস্ক্যান
          </button>

          <button
            type="button"
            disabled={!card.rawFileUrl && !card.processedResult}
            onClick={() => onDeepRescan(card.id)}
            className="font-bangla inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3 text-xs font-semibold text-sky-800 transition-colors hover:bg-sky-100 disabled:opacity-40 dark:border-sky-800/70 dark:bg-sky-950/40 dark:text-sky-300 dark:hover:bg-sky-950/60"
          >
            <ScanSearch className="h-3.5 w-3.5" aria-hidden="true" />
            গভীর স্ক্যান
          </button>

          <button
            type="button"
            onClick={() => onDelete(card.id)}
            aria-label={`সদস্য #${serialBangla} মুছে ফেলুন`}
            className="font-bangla inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50/70 px-3 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300 dark:hover:bg-rose-950/60"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            মুছে ফেলুন
          </button>
        </div>
      </div>

      {/* Non-error Auto-Fixes Info Badge */}
      {data.autoFixes && data.autoFixes.length > 0 && (
        <div
          data-testid="auto-fixes-banner"
          className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-emerald-900 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-200"
        >
          <Sparkles
            className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
            aria-hidden="true"
          />
          <p className="font-bangla text-xs font-semibold leading-relaxed">
            {data.autoFixes.join(' • ')}
          </p>
        </div>
      )}

      {/* 4/8 Digit Mismatch Amber Alert + 1-Tap Fix */}
      {data.digit48Check?.hasMismatch && (
        <div
          role="alert"
          data-testid="digit48-mismatch-alert"
          className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-amber-950 dark:border-amber-700/70 dark:bg-amber-950/45 dark:text-amber-100"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="font-bangla text-xs font-semibold leading-relaxed">
                {data.digit48Check.reason ||
                  'জন্ম তারিখ বা নিবন্ধন নম্বরে ৪ এবং ৮ ডিজিটের অমিল পাওয়া গেছে।'}
              </p>
              {data.dobInWords && (
                <p className="font-bangla text-[11px] text-amber-900/90 dark:text-amber-200/90">
                  কথায় জন্ম তারিখ: <span className="font-semibold">{data.dobInWords}</span>
                </p>
              )}
              {(data.digit48Check.suggestedDob ||
                data.digit48Check.suggestedIdNumber) && (
                <div className="font-mono-code flex flex-wrap gap-2 text-[11px] text-amber-900 dark:text-amber-200">
                  {data.digit48Check.suggestedDob && (
                    <span>DOB → {data.digit48Check.suggestedDob}</span>
                  )}
                  {data.digit48Check.suggestedIdNumber && (
                    <span>ID → {data.digit48Check.suggestedIdNumber}</span>
                  )}
                </div>
              )}
            </div>
          </div>
          {(data.digit48Check.suggestedDob ||
            data.digit48Check.suggestedIdNumber) && (
            <button
              type="button"
              onClick={handleApply48MismatchFix}
              className="font-bangla inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-amber-400 bg-amber-100 px-3.5 text-xs font-semibold text-amber-950 transition-colors hover:bg-amber-200 dark:border-amber-700 dark:bg-amber-900/60 dark:text-amber-100 dark:hover:bg-amber-900"
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ৪/৮ সংশোধন করুন
            </button>
          )}
        </div>
      )}

      {/* Validation Warnings */}
      {(() => {
        const visibleWarnings = data.digit48Check?.hasMismatch
          ? data.warnings.filter((w) => w !== data.digit48Check?.reason)
          : data.warnings;
        if (visibleWarnings.length === 0 || dismissedWarnings) return null;
        return (
          <div
            role="alert"
            className="relative rounded-xl border border-amber-300 bg-amber-50 p-3.5 pr-11 text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200"
          >
            <button
              type="button"
              onClick={() => setDismissedWarnings(true)}
              aria-label="সতর্কতা বন্ধ করুন"
              className="absolute right-1.5 top-1.5 flex h-9 w-9 items-center justify-center rounded-lg text-amber-700 hover:bg-amber-200/50 dark:text-amber-300 dark:hover:bg-amber-900/40"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
            <div className="flex items-start gap-2.5">
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                aria-hidden="true"
              />
              <ul className="font-bangla space-y-1 text-xs font-medium leading-relaxed">
                {visibleWarnings.map((warn, idx) => (
                  <li key={idx}>{warn}</li>
                ))}
              </ul>
            </div>
          </div>
        );
      })()}

      {/* 6 vs 8 Inline-Editable Fields */}
      <div className="space-y-4">
        {groups.map((group) => (
          <div key={group.groupTitle} className="space-y-2">
            <h3 className="font-bangla px-1 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              {group.groupTitle}
            </h3>
            <div className="grid grid-cols-1 gap-2">
              {group.items.map(
                ({ key, label, placeholder, mono, extra, footer }) => {
                  const val = data[key];
                  const isJustCopied = copiedKey === key;
                  const wasCopied = Boolean(copiedTracker[key]);
                  const fieldId = `field-${card.id}-${key}`;

                  return (
                    <div
                      key={key}
                      className={`flex items-stretch justify-between gap-2.5 rounded-xl border p-3 shadow-2xs transition-colors focus-within:border-emerald-500 ${
                        wasCopied
                          ? 'border-emerald-300/80 bg-emerald-50/35 dark:border-emerald-800/70 dark:bg-emerald-950/20'
                          : 'border-slate-200 bg-slate-50/40 dark:border-slate-800 dark:bg-slate-950/40'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="mb-1 flex flex-wrap items-center gap-2">
                          {wasCopied && (
                            <CheckCircle2
                              className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                              aria-label="ইতিমধ্যে কপি হয়েছে"
                            />
                          )}
                          <label
                            htmlFor={fieldId}
                            className="font-bangla text-xs font-medium text-slate-500 dark:text-slate-400"
                          >
                            {label}
                          </label>
                          {extra}
                        </div>
                        <input
                          id={fieldId}
                          name={fieldId}
                          type="text"
                          autoComplete="off"
                          spellCheck={false}
                          value={val}
                          onChange={(e) => handleFieldChange(key, e.target.value)}
                          placeholder={placeholder}
                          className={`w-full rounded-lg bg-transparent py-1 text-base font-semibold text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100 dark:placeholder:text-slate-500 ${
                            mono ? 'font-mono-code tracking-wide' : 'font-bangla'
                          }`}
                        />
                        {footer}
                      </div>

                      <button
                        type="button"
                        onClick={() => copyValue(key, val)}
                        disabled={!val}
                        aria-label={`${label} কপি করুন`}
                        data-copied={wasCopied ? 'true' : 'false'}
                        className={`font-bangla flex min-h-[44px] min-w-[80px] shrink-0 items-center justify-center gap-1.5 self-center rounded-xl border px-3 text-xs font-semibold transition-colors active:scale-[0.97] disabled:opacity-40 ${
                          isJustCopied
                            ? 'border-emerald-600 bg-emerald-600 text-white'
                            : wasCopied
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                        }`}
                      >
                        {isJustCopied ? (
                          <>
                            <Check className="h-4 w-4" aria-hidden="true" />
                            কপি হয়েছে
                          </>
                        ) : wasCopied ? (
                          <>
                            <Check className="h-4 w-4" aria-hidden="true" />
                            আবার কপি
                          </>
                        ) : (
                          <>
                            <Copy className="h-4 w-4" aria-hidden="true" />
                            কপি
                          </>
                        )}
                      </button>
                    </div>
                  );
                }
              )}
            </div>

            {group.groupTitle === 'মাতার তথ্য' &&
              !showParentEnglish &&
              (data.fatherNameBangla || data.motherNameBangla) && (
                <button
                  type="button"
                  onClick={handleRevealParentEnglishZeroApi}
                  className="font-bangla inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-sky-200 bg-sky-50/80 px-3.5 py-1.5 text-xs font-semibold text-sky-800 transition-colors hover:bg-sky-100 dark:border-sky-800/70 dark:bg-sky-950/40 dark:text-sky-300 dark:hover:bg-sky-950/60"
                >
                  + পিতা-মাতার ইংরেজি দেখান
                </button>
              )}
          </div>
        ))}
      </div>

      {/* Per-Card Copy All & Collapsible Raw JSON / Debug View */}
      <div className="space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex shrink-0 rounded-xl border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-950">
            <button
              type="button"
              onClick={() => setCopyAllMode('tsv')}
              title="এক্সেল বা গুগল শিটে পেস্ট করার জন্য (Tab)"
              className={`font-bangla min-h-[40px] rounded-lg px-2.5 text-xs font-medium transition-colors ${
                copyAllMode === 'tsv'
                  ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              Excel
            </button>
            <button
              type="button"
              onClick={() => setCopyAllMode('lines')}
              title="লাইন বাই লাইন ফরম্যাট"
              className={`font-bangla min-h-[40px] rounded-lg px-2.5 text-xs font-medium transition-colors ${
                copyAllMode === 'lines'
                  ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              Line
            </button>
          </div>

          <button
            type="button"
            onClick={handleCopyCardAll}
            className={`font-bangla flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold text-white transition-colors ${
              copiedKey === '__all__'
                ? 'bg-emerald-700'
                : 'bg-emerald-600 hover:bg-emerald-700'
            }`}
          >
            {copiedKey === '__all__' ? (
              <>
                <Check className="h-4 w-4" aria-hidden="true" />
                কার্ডটি কপি হয়েছে
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" aria-hidden="true" />
                এই সদস্যের সব কপি ({copyAllMode === 'tsv' ? 'Excel TSV' : 'Line'})
              </>
            )}
          </button>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-950/50">
          <button
            type="button"
            onClick={() => setShowJson((s) => !s)}
            className="font-bangla flex min-h-[44px] w-full items-center justify-between px-3.5 text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
          >
            <span className="inline-flex items-center gap-2">
              <Code2 className="h-4 w-4" aria-hidden="true" />
              Raw JSON / ডিবাগ ভিউ
            </span>
            {showJson ? (
              <ChevronUp className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            )}
          </button>

          {showJson && (
            <pre className="font-mono-code overflow-x-auto border-t border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
              {JSON.stringify(data, null, 2)}
            </pre>
          )}
        </div>
      </div>
    </article>
  );
}
