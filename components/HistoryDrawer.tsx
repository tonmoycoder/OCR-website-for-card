'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  ChevronRight,
  FileText,
  History,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { ScanHistoryItem } from '@/lib/batch-queue';
import type { ExtractedPersonData } from '@/lib/normalize-bd-doc';

export type { ScanHistoryItem };

interface HistoryDrawerProps {
  open: boolean;
  items: ScanHistoryItem[];
  onClose: () => void;
  onSelect: (item: ScanHistoryItem) => void;
  onDelete: (id: string) => void;
  onClearAll: () => void;
}

const DOC_LABEL: Record<ExtractedPersonData['documentType'], string> = {
  NID: 'NID কার্ড',
  BIRTH_CERT_DIGITAL: 'ডিজিটাল জন্ম সনদ',
  BIRTH_CERT_OLD: 'পুরোনো জন্ম সনদ',
  UNKNOWN: 'অন্যান্য ডকুমেন্ট',
};

export function HistoryDrawer({
  open,
  items,
  onClose,
  onSelect,
  onDelete,
  onClearAll,
}: HistoryDrawerProps) {
  const [query, setQuery] = useState('');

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

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.data.banglaName.toLowerCase().includes(q) ||
        item.data.englishName.toLowerCase().includes(q) ||
        item.data.idNumber.includes(q)
    );
  }, [items, query]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end overscroll-contain bg-slate-950/60 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-950"
        role="dialog"
        aria-modal="true"
        aria-label="স্ক্যান হিস্ট্রি"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3.5 dark:border-slate-800">
          <div className="flex min-w-0 items-center gap-2.5">
            <History
              className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <h2 className="font-bangla truncate text-base font-semibold text-slate-900 dark:text-slate-100">
                সাম্প্রতিক স্ক্যান ({items.length}/15)
              </h2>
              <p className="font-bangla truncate text-xs text-slate-500 dark:text-slate-400">
                শুধুমাত্র আপনার ব্রাউজারে সংরক্ষিত
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="বন্ধ করুন"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="border-b border-slate-200 p-3 dark:border-slate-800">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="হিস্ট্রিতে খুঁজুন"
              placeholder="নাম বা NID/জন্ম নম্বর দিয়ে খুঁজুন…"
              className="font-bangla min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
          {filtered.length === 0 ? (
            <div className="flex h-48 flex-col items-center justify-center text-center">
              <FileText
                className="mb-2 h-8 w-8 text-slate-300 dark:text-slate-700"
                aria-hidden="true"
              />
              <p className="font-bangla text-sm text-slate-500 dark:text-slate-400">
                {items.length === 0
                  ? 'এখনো কোনো স্ক্যান সংরক্ষিত নেই'
                  : 'কোনো মিল পাওয়া যায়নি'}
              </p>
            </div>
          ) : (
            filtered.map((item) => (
              <div
                key={item.id}
                className="group flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 transition-colors hover:border-emerald-500/50 hover:bg-white dark:border-slate-800 dark:bg-slate-900/70 dark:hover:bg-slate-900"
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelect(item);
                    onClose();
                  }}
                  className="flex min-h-[44px] min-w-0 flex-1 items-center justify-between gap-2 text-left"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-bangla truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {item.data.banglaName ||
                          item.data.englishName ||
                          'নাম পাওয়া যায়নি'}
                      </span>
                      <span className="shrink-0 rounded-md bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                        {DOC_LABEL[item.data.documentType]}
                      </span>
                    </div>
                    <p className="font-mono-code mt-0.5 truncate text-xs text-slate-600 dark:text-slate-400">
                      {item.data.idNumber || 'নম্বর নেই'} •{' '}
                      {item.data.dob || 'তারিখ নেই'}
                    </p>
                  </div>
                  <ChevronRight
                    className="h-4 w-4 shrink-0 text-slate-400"
                    aria-hidden="true"
                  />
                </button>

                <button
                  type="button"
                  onClick={() => onDelete(item.id)}
                  aria-label="মুছে ফেলুন"
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            ))
          )}
        </div>

        {items.length > 0 && (
          <div className="border-t border-slate-200 p-3 dark:border-slate-800">
            <button
              type="button"
              onClick={onClearAll}
              className="font-bangla flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 text-sm font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300 dark:hover:bg-rose-950/60"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              সব হিস্ট্রি মুছে ফেলুন
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
