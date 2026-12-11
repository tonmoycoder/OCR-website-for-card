'use client';

import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  RefreshCw,
  Sparkles,
  UserPlus,
  X,
} from 'lucide-react';
import {
  formatEnglishUpper,
  validateBirthRegNumber,
} from '@/lib/bd-brc-validator';
import {
  applyBegampurManualAssist,
  sanitizeTsvCell,
} from '@/lib/batch-queue';
import {
  normalizeExtractedData,
  type ExtractedPersonData,
} from '@/lib/normalize-bd-doc';
import {
  computeAgeFromDob,
  transliterateBanglaNameToEnglish,
} from '@/lib/transliterate';

interface ResultCardProps {
  data: ExtractedPersonData;
  onChange: (updated: ExtractedPersonData) => void;
  onReset: () => void;
  onAddToFamily: () => void;
  isAddedToFamily?: boolean;
  showParentEnglishDefault?: boolean;
  padZero?: boolean;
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

export function ResultCard({
  data,
  onChange,
  onReset,
  onAddToFamily,
  isAddedToFamily = false,
  showParentEnglishDefault = false,
  padZero = true,
}: ResultCardProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [copiedTracker, setCopiedTracker] = useState<Record<string, boolean>>({});
  const [dismissedWarnings, setDismissedWarnings] = useState(false);
  const [showJson, setShowJson] = useState(false);
  const [copyAllMode, setCopyAllMode] = useState<'tsv' | 'lines'>('tsv');
  const [revealedParentEnglish, setRevealedParentEnglish] = useState(false);

  const hasParentEnglishData = Boolean(
    data.fatherNameEnglish || data.motherNameEnglish
  );
  const showParentEnglish = Boolean(
    showParentEnglishDefault || revealedParentEnglish || hasParentEnglishData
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
      onChange(updated);
      return;
    }

    const next: ExtractedPersonData = {
      ...data,
      [field]: nextValue,
    };
    if (field === 'englishName' && data.isEnglishNameGenerated) {
      next.isEnglishNameGenerated = false;
    }
    if (field === 'fatherNameEnglish' && data.isFatherEnglishGenerated) {
      next.isFatherEnglishGenerated = false;
    }
    if (field === 'motherNameEnglish' && data.isMotherEnglishGenerated) {
      next.isMotherEnglishGenerated = false;
    }
    if (
      field === 'dob' &&
      (data.documentType === 'BIRTH_CERT_DIGITAL' ||
        data.documentType === 'BIRTH_CERT_OLD')
    ) {
      next.brcSegments = validateBirthRegNumber(
        data.idNumber,
        nextValue,
        data.documentType,
        data.unionName ?? ''
      );
    }
    onChange(next);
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
    onChange({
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
    onChange({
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
    onChange(
      applyBegampurManualAssist(data, {
        padZero,
        includeParentEnglish: showParentEnglish,
      })
    );
  }

  function handleCopyAll() {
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
                  className="font-bangla inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/50"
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
                        className="font-bangla inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/50"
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
                        className="font-bangla inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/50"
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
                বয়স: {ageYears} বছর • {badge.shortLabel}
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
    <div className="space-y-3.5 pb-32">
      {/* Header badge & Copy Progress */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`font-bangla inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold ${badge.style}`}
          >
            {badge.label}
          </span>
          {copiedCount > 0 && (
            <span className="font-bangla inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              {copiedCount}/{totalFieldCount} কপি করা হয়েছে
            </span>
          )}
        </div>
        <span className="font-bangla text-xs text-slate-500 dark:text-slate-400">
          প্রয়োজনে সরাসরি লিখে এডিট করুন
        </span>
      </div>

      {/* Validation Warnings */}
      {data.warnings.length > 0 && !dismissedWarnings && (
        <div
          role="alert"
          className="relative rounded-xl border border-amber-300 bg-amber-50 p-3.5 pr-10 text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <button
            type="button"
            onClick={() => setDismissedWarnings(true)}
            aria-label="সতর্কতা বন্ধ করুন"
            className="absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded-lg text-amber-700 hover:bg-amber-200/50 dark:text-amber-300 dark:hover:bg-amber-900/40"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
          <div className="flex items-start gap-2.5">
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
              aria-hidden="true"
            />
            <ul className="font-bangla space-y-1 text-xs font-medium leading-relaxed">
              {data.warnings.map((warn, idx) => (
                <li key={idx}>{warn}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* Separate Inline-Editable Cards */}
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

                  return (
                    <div
                      key={key}
                      className={`flex items-stretch justify-between gap-2.5 rounded-xl border p-3 shadow-2xs transition-colors focus-within:border-emerald-500 ${
                        wasCopied
                          ? 'border-emerald-300/80 bg-emerald-50/35 dark:border-emerald-800/70 dark:bg-emerald-950/20'
                          : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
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
                            htmlFor={`field-${key}`}
                            className="font-bangla text-xs font-medium text-slate-500 dark:text-slate-400"
                          >
                            {label}
                          </label>
                          {extra}
                        </div>
                        <input
                          id={`field-${key}`}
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
                        className={`font-bangla flex min-h-[44px] min-w-[84px] shrink-0 items-center justify-center gap-1.5 self-center rounded-xl border px-3 text-xs font-semibold transition-colors active:scale-[0.97] disabled:opacity-40 ${
                          isJustCopied
                            ? 'border-emerald-600 bg-emerald-600 text-white'
                            : wasCopied
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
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
                  className="font-bangla inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-sky-200 bg-sky-50/80 px-3.5 py-1 text-xs font-semibold text-sky-800 transition-colors hover:bg-sky-100 dark:border-sky-800/70 dark:bg-sky-950/40 dark:text-sky-300 dark:hover:bg-sky-950/60"
                >
                  + পিতা-মাতার ইংরেজি দেখান
                </button>
              )}
          </div>
        ))}
      </div>

      {/* Collapsible Raw JSON / Verbatim View */}
      <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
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

      {/* Sticky Bottom Action Bar */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 px-3 py-2.5 backdrop-blur-md dark:border-slate-800 dark:bg-slate-950/95">
        <div className="mx-auto flex max-w-2xl flex-wrap items-center gap-2">
          <div className="flex shrink-0 rounded-xl border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-900">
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
            onClick={handleCopyAll}
            className={`font-bangla flex min-h-[46px] flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-white transition-colors active:scale-[0.98] sm:text-sm ${
              copiedKey === '__all__'
                ? 'bg-emerald-700'
                : 'bg-emerald-600 hover:bg-emerald-700'
            }`}
          >
            {copiedKey === '__all__' ? (
              <>
                <Check className="h-4 w-4" aria-hidden="true" />
                কপি হয়েছে
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" aria-hidden="true" />
                সব কপি
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onAddToFamily}
            disabled={isAddedToFamily}
            className={`font-bangla flex min-h-[46px] shrink-0 items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors sm:text-sm ${
              isAddedToFamily
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                : 'border-emerald-600 bg-white text-emerald-700 hover:bg-emerald-50 dark:border-emerald-700 dark:bg-slate-900 dark:text-emerald-300 dark:hover:bg-emerald-950/40'
            }`}
          >
            {isAddedToFamily ? (
              <>
                <Check className="h-4 w-4" aria-hidden="true" />
                পরিবারে যুক্ত
              </>
            ) : (
              <>
                <UserPlus className="h-4 w-4" aria-hidden="true" />
                + পরিবারে যোগ
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onReset}
            className="font-bangla flex min-h-[46px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 sm:text-sm"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            নতুন
          </button>
        </div>
      </div>
    </div>
  );
}
