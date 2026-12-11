'use client';

import { useEffect, useState } from 'react';
import {
  Check,
  ChevronRight,
  Copy,
  RefreshCw,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { sanitizeTsvCell, toBanglaDigits } from '@/lib/batch-queue';
import type { ExtractedPersonData } from '@/lib/normalize-bd-doc';
import { computeAgeFromDob } from '@/lib/transliterate';

export interface FamilyMemberItem {
  id: string;
  addedAt: string;
  data: ExtractedPersonData;
}

interface FamilyDrawerProps {
  open: boolean;
  members: FamilyMemberItem[];
  onClose: () => void;
  onSelect: (member: FamilyMemberItem) => void;
  onRemove: (id: string) => void;
  onClearFamily: () => void;
}

const DOC_SHORT: Record<ExtractedPersonData['documentType'], string> = {
  NID: 'NID',
  BIRTH_CERT_DIGITAL: 'ডিজিটাল জন্ম সনদ',
  BIRTH_CERT_OLD: 'পুরোনো জন্ম সনদ',
  UNKNOWN: 'ডকুমেন্ট',
};

export function formatFamilyTsv(members: FamilyMemberItem[]): string {
  return members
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

export function FamilyDrawer({
  open,
  members,
  onClose,
  onSelect,
  onRemove,
  onClearFamily,
}: FamilyDrawerProps) {
  const [copiedAll, setCopiedAll] = useState(false);

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, open]);

  if (!open) return null;

  async function handleCopyFamilyTsv() {
    if (members.length === 0) return;
    const tsv = formatFamilyTsv(members);
    try {
      await navigator.clipboard.writeText(tsv);
      navigator.vibrate?.(40);
      setCopiedAll(true);
      window.setTimeout(() => setCopiedAll(false), 1800);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = tsv;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopiedAll(true);
      window.setTimeout(() => setCopiedAll(false), 1800);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end overscroll-contain bg-slate-950/60 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-950"
        role="dialog"
        aria-modal="true"
        aria-label="পরিবারের সদস্য তালিকা"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3.5 dark:border-slate-800">
          <div className="flex min-w-0 items-center gap-2.5">
            <Users
              className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <h2 className="font-bangla truncate text-base font-semibold text-slate-900 dark:text-slate-100">
                পরিবার ব্যাচ তালিকা ({toBanglaDigits(members.length)} জন)
              </h2>
              <p className="font-bangla truncate text-xs text-slate-500 dark:text-slate-400">
                এক ক্লিকেই পুরো পরিবার Excel / Google Sheets-এ পেস্ট করুন
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="পরিবার তালিকা বন্ধ করুন"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
          {members.length === 0 ? (
            <div className="flex h-56 flex-col items-center justify-center px-4 text-center">
              <Users
                className="mb-2 h-9 w-9 text-slate-300 dark:text-slate-700"
                aria-hidden="true"
              />
              <p className="font-bangla text-sm font-medium text-slate-600 dark:text-slate-300">
                এখনো কোনো পরিবারের সদস্য স্ক্যান হয়নি
              </p>
              <p className="font-bangla mt-1 text-xs text-slate-400">
                কার্ডগুলো আপলোড করে &ldquo;সব স্ক্যান করুন&rdquo; বাটনে চাপুন
              </p>
            </div>
          ) : (
            members.map((member, index) => {
              const age = computeAgeFromDob(member.data.dob);
              return (
                <div
                  key={member.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/70"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelect(member);
                      onClose();
                    }}
                    className="flex min-h-[44px] min-w-0 flex-1 items-center justify-between gap-2 text-left"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bangla rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                          সদস্য #{toBanglaDigits(index + 1)}
                        </span>
                        <span className="font-bangla truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {member.data.banglaName ||
                            member.data.englishName ||
                            'নাম নেই'}
                        </span>
                        <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          {DOC_SHORT[member.data.documentType]}
                        </span>
                      </div>
                      {member.data.englishName && (
                        <p className="font-mono-code truncate text-[11px] text-slate-600 dark:text-slate-400">
                          {member.data.englishName}
                        </p>
                      )}
                      <p className="font-mono-code truncate text-xs text-slate-600 dark:text-slate-400">
                        {member.data.idNumber || 'নম্বর নেই'} •{' '}
                        {member.data.dob || 'তারিখ নেই'}
                        {age !== null ? ` (${age} বছর)` : ''}
                      </p>
                    </div>
                    <ChevronRight
                      className="h-4 w-4 shrink-0 text-slate-400"
                      aria-hidden="true"
                    />
                  </button>

                  <button
                    type="button"
                    onClick={() => onRemove(member.id)}
                    aria-label="সদস্য বাদ দিন"
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              );
            })
          )}
        </div>

        {members.length > 0 && (
          <div className="space-y-2 border-t border-slate-200 p-3 dark:border-slate-800">
            <button
              type="button"
              onClick={handleCopyFamilyTsv}
              className={`font-bangla flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold text-white transition-colors ${
                copiedAll
                  ? 'bg-emerald-700'
                  : 'bg-emerald-600 hover:bg-emerald-700'
              }`}
            >
              {copiedAll ? (
                <>
                  <Check className="h-4 w-4" aria-hidden="true" />
                  পুরো পরিবার কপি হয়েছে ({toBanglaDigits(members.length)} জন)
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" aria-hidden="true" />
                  পুরো পরিবার কপি করুন (Excel / Sheet TSV)
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                onClearFamily();
                onClose();
              }}
              className="font-bangla flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              নতুন পরিবার শুরু করুন
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
