'use client';

import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  RefreshCw,
  X,
} from 'lucide-react';
import type { ExtractedPersonData } from '@/lib/normalize-bd-doc';

interface ResultCardProps {
  data: ExtractedPersonData;
  onChange: (updated: ExtractedPersonData) => void;
  onReset: () => void;
}

type EditableFieldKey =
  | 'banglaName'
  | 'englishName'
  | 'fatherName'
  | 'motherName'
  | 'dob'
  | 'idNumber';

const DOC_BADGE: Record<
  ExtractedPersonData['documentType'],
  { label: string; style: string }
> = {
  NID: {
    label: 'স্মার্ট / এনআইডি',
    style:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800',
  },
  BIRTH_CERT_DIGITAL: {
    label: 'ডিজিটাল জন্ম নিবন্ধন',
    style:
      'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800',
  },
  BIRTH_CERT_OLD: {
    label: 'পুরোনো বাংলা জন্ম নিবন্ধন',
    style:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800',
  },
  UNKNOWN: {
    label: 'অন্যান্য ডকুমেন্ট',
    style:
      'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  },
};

export function ResultCard({ data, onChange, onReset }: ResultCardProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [dismissedWarnings, setDismissedWarnings] = useState(false);
  const [showJson, setShowJson] = useState(false);
  const [copyAllMode, setCopyAllMode] = useState<'tsv' | 'lines'>('tsv');

  async function copyValue(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        navigator.vibrate?.(40);
      }
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1500);
    } catch {
      // Fallback for older mobile webviews
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1500);
    }
  }

  function handleFieldChange(field: EditableFieldKey, value: string) {
    const next: ExtractedPersonData = {
      ...data,
      [field]: value,
    };
    if (field === 'englishName' && data.isEnglishNameGenerated) {
      next.isEnglishNameGenerated = false;
    }
    onChange(next);
  }

  function handleCopyAll() {
    const payload =
      copyAllMode === 'tsv'
        ? [
            data.banglaName,
            data.englishName,
            data.fatherName,
            data.motherName,
            data.dob,
            data.idNumber,
          ].join('\t')
        : [
            `নাম (বাংলা): ${data.banglaName}`,
            `Name (English): ${data.englishName}`,
            `পিতার নাম: ${data.fatherName}`,
            `মাতার নাম: ${data.motherName}`,
            `জন্ম তারিখ: ${data.dob}`,
            `NID / জন্ম নিবন্ধন নম্বর: ${data.idNumber}`,
          ].join('\n');

    void copyValue('__all__', payload);
  }

  const badge = DOC_BADGE[data.documentType] ?? DOC_BADGE.UNKNOWN;
  const digitCount = data.idNumber.replace(/[^0-9]/g, '').length;

  const fields: Array<{
    key: EditableFieldKey;
    label: string;
    placeholder: string;
    mono?: boolean;
    extra?: React.ReactNode;
  }> = [
    {
      key: 'banglaName',
      label: 'নাম (বাংলা)',
      placeholder: 'যেমন: মোঃ নাইম ইসলাম',
    },
    {
      key: 'englishName',
      label: 'Name (English)',
      placeholder: 'e.g. Md Naim Islam',
      extra: data.isEnglishNameGenerated ? (
        <span className="font-bangla inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:border-amber-700/70 dark:bg-amber-950/60 dark:text-amber-300">
          AI Suggested • বানান দেখে নিন
        </span>
      ) : null,
    },
    {
      key: 'fatherName',
      label: 'পিতার নাম (Father’s Name)',
      placeholder: 'পিতার নাম',
    },
    {
      key: 'motherName',
      label: 'মাতার নাম (Mother’s Name)',
      placeholder: 'মাতার নাম',
    },
    {
      key: 'dob',
      label: 'জন্ম তারিখ (Date of Birth)',
      placeholder: 'DD/MM/YYYY',
      mono: true,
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
    },
  ];

  return (
    <div className="space-y-3 pb-24">
      {/* Header badge */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <span
          className={`font-bangla inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold ${badge.style}`}
        >
          {badge.label}
        </span>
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
            <X className="h-4 w-4" />
          </button>
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <ul className="font-bangla space-y-1 text-xs font-medium leading-relaxed">
              {data.warnings.map((warn, idx) => (
                <li key={idx}>{warn}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* 6 Separate Inline-Editable Cards with Individual Copy Buttons */}
      <div className="grid grid-cols-1 gap-2.5">
        {fields.map(({ key, label, placeholder, mono, extra }) => {
          const val = data[key];
          const isCopied = copiedKey === key;

          return (
            <div
              key={key}
              className="flex items-stretch justify-between gap-2.5 rounded-xl border border-slate-200 bg-white p-3 shadow-2xs transition focus-within:border-emerald-500 dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="min-w-0 flex-1">
                <div className="mb-1 flex flex-wrap items-center gap-2">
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
                  value={val}
                  onChange={(e) => handleFieldChange(key, e.target.value)}
                  placeholder={placeholder}
                  className={`w-full rounded-lg bg-transparent py-1 text-base font-semibold text-slate-900 placeholder:text-slate-300 focus:outline-none dark:text-slate-100 dark:placeholder:text-slate-600 ${
                    mono ? 'font-mono-code tracking-wide' : 'font-bangla'
                  }`}
                />
              </div>

              <button
                type="button"
                onClick={() => copyValue(key, val)}
                disabled={!val}
                aria-label={`${label} কপি করুন`}
                className={`font-bangla flex min-h-[44px] min-w-[84px] shrink-0 items-center justify-center gap-1.5 self-center rounded-xl border px-3 text-xs font-semibold transition active:scale-[0.97] disabled:opacity-40 ${
                  isCopied
                    ? 'border-emerald-500 bg-emerald-600 text-white'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {isCopied ? (
                  <>
                    <Check className="h-4 w-4" />
                    কপি হয়েছে
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4" />
                    কপি
                  </>
                )}
              </button>
            </div>
          );
        })}
      </div>

      {/* Collapsible Raw JSON / Debug View */}
      <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <button
          type="button"
          onClick={() => setShowJson((s) => !s)}
          className="font-bangla flex min-h-[44px] w-full items-center justify-between px-3.5 text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
        >
          <span className="inline-flex items-center gap-2">
            <Code2 className="h-4 w-4" />
            Raw JSON / ডিবাগ ভিউ
          </span>
          {showJson ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </button>

        {showJson && (
          <pre className="font-mono-code overflow-x-auto border-t border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
            {JSON.stringify(data, null, 2)}
          </pre>
        )}
      </div>

      {/* Sticky Bottom Action Bar */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 px-3 py-2.5 backdrop-blur-md dark:border-slate-800 dark:bg-slate-950/95">
        <div className="mx-auto flex max-w-2xl items-center gap-2">
          <div className="flex shrink-0 rounded-xl border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-900">
            <button
              type="button"
              onClick={() => setCopyAllMode('tsv')}
              title="এক্সেল বা গুগল শিটে পেস্ট করার জন্য (Tab)"
              className={`font-bangla min-h-[40px] rounded-lg px-2.5 text-xs font-medium transition ${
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
              className={`font-bangla min-h-[40px] rounded-lg px-2.5 text-xs font-medium transition ${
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
            className={`font-bangla flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold text-white transition active:scale-[0.98] ${
              copiedKey === '__all__'
                ? 'bg-emerald-700'
                : 'bg-emerald-600 hover:bg-emerald-700'
            }`}
          >
            {copiedKey === '__all__' ? (
              <>
                <Check className="h-4 w-4" />
                সব কপি হয়েছে
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" />
                সব কপি করুন
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onReset}
            className="font-bangla flex min-h-[46px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3.5 text-sm font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            <RefreshCw className="h-4 w-4" />
            নতুন
          </button>
        </div>
      </div>
    </div>
  );
}
