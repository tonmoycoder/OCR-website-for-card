'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  ClipboardPaste,
  ImagePlus,
  Shield,
  UploadCloud,
} from 'lucide-react';

interface CaptureZoneProps {
  onFilesSelected: (files: File[]) => void;
  hasCards?: boolean;
  disabled?: boolean;
}

export function CaptureZone({
  onFilesSelected,
  hasCards = false,
  disabled = false,
}: CaptureZoneProps) {
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    function handlePaste(e: ClipboardEvent) {
      if (disabled) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      const imageFiles: File[] = [];
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            imageFiles.push(file);
          }
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault();
        onFilesSelected(imageFiles);
      }
    }

    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [disabled, onFilesSelected]);

  function handleCameraChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []).filter((file) =>
      file.type.startsWith('image/')
    );
    if (files.length > 0) {
      onFilesSelected(files);
    }
    e.target.value = '';
  }

  function handleGalleryChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []).filter((file) =>
      file.type.startsWith('image/')
    );
    if (files.length > 0) {
      onFilesSelected(files);
    }
    e.target.value = '';
  }

  function handleDrop(e: React.DragEvent<HTMLElement>) {
    e.preventDefault();
    setIsDragging(false);
    if (disabled) return;
    const files = Array.from(e.dataTransfer.files ?? []).filter((file) =>
      file.type.startsWith('image/')
    );
    if (files.length > 0) {
      onFilesSelected(files);
    }
  }

  return (
    <section
      aria-label="ছবি আপলোড ও ক্যাপচার"
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
      className={`rounded-2xl border-2 border-dashed transition-colors ${
        hasCards ? 'p-3.5 sm:p-4' : 'p-5 sm:p-8'
      } ${
        isDragging
          ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30'
          : 'border-slate-300 bg-white dark:border-slate-800 dark:bg-slate-900'
      }`}
    >
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleCameraChange}
        className="hidden"
        disabled={disabled}
        aria-label="ক্যামেরা ইনপুট"
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        multiple
        onChange={handleGalleryChange}
        className="hidden"
        disabled={disabled}
        aria-label="গ্যালারি একাধিক ছবি ইনপুট"
      />

      {hasCards ? (
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h2 className="font-bangla text-sm font-semibold text-slate-900 dark:text-slate-100">
              পরিবারের আরও সদস্যের কার্ড যোগ করুন
            </h2>
            <p className="font-bangla text-xs text-slate-500 dark:text-slate-400">
              একাধিক ছবি নির্বাচন, ড্র্যাগ-ড্রপ অথবা Ctrl+V করে ব্যাচে যোগ করতে পারেন
            </p>
          </div>
          <div className="grid shrink-0 grid-cols-1 gap-2 sm:flex sm:items-center">
            <button
              type="button"
              disabled={disabled}
              onClick={() => cameraInputRef.current?.click()}
              className="font-bangla flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-emerald-700 active:scale-[0.99] disabled:opacity-50"
            >
              <Camera className="h-4 w-4 shrink-0" aria-hidden="true" />
              ক্যামেরা: পরবর্তী সদস্য
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => galleryInputRef.current?.click()}
              className="font-bangla flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100 active:scale-[0.99] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
            >
              <ImagePlus className="h-4 w-4 shrink-0" aria-hidden="true" />
              গ্যালারি / ফাইল নিন
            </button>
          </div>
        </div>
      ) : (
        <div className="mx-auto flex max-w-lg flex-col items-center text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400">
            <UploadCloud className="h-6 w-6" aria-hidden="true" />
          </div>

          <h2 className="font-bangla text-lg font-semibold text-slate-900 dark:text-slate-100">
            পরিবারের NID বা জন্ম নিবন্ধনের ছবি তুলুন / আপলোড করুন
          </h2>
          <p className="font-bangla mt-1 text-sm text-slate-500 dark:text-slate-400">
            একসাথে একাধিক কার্ড নিন বা ক্যামেরা দিয়ে একের পর এক সদস্য যোগ করুন
          </p>

          <div className="mt-5 grid w-full grid-cols-1 gap-3 sm:grid-cols-2">
            <button
              type="button"
              disabled={disabled}
              onClick={() => cameraInputRef.current?.click()}
              className="font-bangla flex min-h-[52px] items-center justify-center gap-2.5 rounded-xl bg-emerald-600 px-5 py-3 text-base font-semibold text-white shadow-xs transition-colors hover:bg-emerald-700 active:scale-[0.99] disabled:opacity-50"
            >
              <Camera className="h-5 w-5 shrink-0" aria-hidden="true" />
              ক্যামেরা দিয়ে তুলুন
            </button>

            <button
              type="button"
              disabled={disabled}
              onClick={() => galleryInputRef.current?.click()}
              className="font-bangla flex min-h-[52px] items-center justify-center gap-2.5 rounded-xl border border-slate-300 bg-slate-50 px-5 py-3 text-base font-semibold text-slate-800 transition-colors hover:bg-slate-100 active:scale-[0.99] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
            >
              <ImagePlus className="h-5 w-5 shrink-0" aria-hidden="true" />
              গ্যালারি / ফাইল নিন
            </button>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-xs text-slate-500 dark:text-slate-400">
            <span className="font-bangla inline-flex items-center gap-1.5">
              <ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />
              ডেস্কটপে ড্র্যাগ-ড্রপ বা Ctrl+V করুন
            </span>
            <span className="font-bangla inline-flex items-center gap-1.5">
              <Shield
                className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400"
                aria-hidden="true"
              />
              সার্ভারে কোনো ছবি সেভ হয় না
            </span>
          </div>
        </div>
      )}
    </section>
  );
}
