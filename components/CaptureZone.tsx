'use client';

import { useEffect, useRef, useState } from 'react';
import { Camera, ImagePlus, UploadCloud, ClipboardPaste, Shield } from 'lucide-react';

interface CaptureZoneProps {
  onImageSelected: (file: File) => void;
  disabled?: boolean;
}

export function CaptureZone({ onImageSelected, disabled = false }: CaptureZoneProps) {
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    function handlePaste(e: ClipboardEvent) {
      if (disabled) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            onImageSelected(file);
            return;
          }
        }
      }
    }

    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [disabled, onImageSelected]);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) {
      onImageSelected(file);
    }
    e.target.value = '';
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
    if (disabled) return;
    const file = e.dataTransfer.files?.[0];
    if (file && file.type.startsWith('image/')) {
      onImageSelected(file);
    }
  }

  return (
    <section
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
      className={`rounded-2xl border-2 border-dashed p-5 transition sm:p-8 ${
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
        onChange={handleFileChange}
        className="hidden"
        disabled={disabled}
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        onChange={handleFileChange}
        className="hidden"
        disabled={disabled}
      />

      <div className="mx-auto flex max-w-lg flex-col items-center text-center">
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400">
          <UploadCloud className="h-6 w-6" />
        </div>

        <h2 className="font-bangla text-lg font-semibold text-slate-900 dark:text-slate-100">
          NID বা জন্ম নিবন্ধনের ছবি তুলুন / আপলোড করুন
        </h2>
        <p className="font-bangla mt-1 text-sm text-slate-500 dark:text-slate-400">
          স্মার্ট NID, পুরোনো NID, ডিজিটাল বা হাতে লেখা পুরোনো জন্ম সনদ—সব ফরম্যাট সাপোর্টেড
        </p>

        <div className="mt-5 grid w-full grid-cols-1 gap-3 sm:grid-cols-2">
          <button
            type="button"
            disabled={disabled}
            onClick={() => cameraInputRef.current?.click()}
            className="font-bangla flex min-h-[52px] items-center justify-center gap-2.5 rounded-xl bg-emerald-600 px-5 py-3 text-base font-semibold text-white shadow-xs transition hover:bg-emerald-700 active:scale-[0.99] disabled:opacity-50"
          >
            <Camera className="h-5 w-5" />
            ক্যামেরা দিয়ে তুলুন
          </button>

          <button
            type="button"
            disabled={disabled}
            onClick={() => galleryInputRef.current?.click()}
            className="font-bangla flex min-h-[52px] items-center justify-center gap-2.5 rounded-xl border border-slate-300 bg-slate-50 px-5 py-3 text-base font-semibold text-slate-800 transition hover:bg-slate-100 active:scale-[0.99] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            <ImagePlus className="h-5 w-5" />
            গ্যালারি / ফাইল নিন
          </button>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-xs text-slate-500 dark:text-slate-400">
          <span className="font-bangla inline-flex items-center gap-1.5">
            <ClipboardPaste className="h-3.5 w-3.5" />
            ডেস্কটপে ড্র্যাগ-ড্রপ বা Ctrl+V করুন
          </span>
          <span className="font-bangla inline-flex items-center gap-1.5">
            <Shield className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            সার্ভারে কোনো ছবি সেভ হয় না
          </span>
        </div>
      </div>
    </section>
  );
}
