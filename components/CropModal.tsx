'use client';

import { useCallback, useEffect, useState } from 'react';
import Cropper, { type Area } from 'react-easy-crop';
import {
  Check,
  Crop,
  Loader2,
  RotateCcw,
  RotateCw,
  ScanLine,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  processImageForScan,
  type CropAreaPixels,
  type ProcessedImageResult,
} from '@/lib/image-utils';

export interface CropModalResultMeta {
  rotation: number;
  cropArea: CropAreaPixels | null;
}

interface CropModalProps {
  imageSrc: string;
  mode?: 'staging' | 'rescan';
  initialRotation?: number;
  onCancel: () => void;
  onScanReady: (
    processed: ProcessedImageResult,
    meta?: CropModalResultMeta
  ) => void;
}

export function CropModal({
  imageSrc,
  mode = 'rescan',
  initialRotation = 0,
  onCancel,
  onScanReady,
}: CropModalProps) {
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(initialRotation);
  const [croppedAreaPixels, setCroppedAreaPixels] = useState<Area | null>(null);
  const [processing, setProcessing] = useState(false);
  const [localError, setLocalError] = useState('');

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !processing) {
        onCancel();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onCancel, processing]);

  const onCropComplete = useCallback((_area: Area, areaPixels: Area) => {
    setCroppedAreaPixels(areaPixels);
  }, []);

  async function handleConfirm(skipCrop: boolean) {
    setProcessing(true);
    setLocalError('');
    const chosenCrop: CropAreaPixels | null = skipCrop ? null : croppedAreaPixels;
    try {
      const processed = await processImageForScan(
        imageSrc,
        rotation,
        chosenCrop
      );
      onScanReady(processed, { rotation, cropArea: chosenCrop });
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'ছবি প্রসেস করা যায়নি।'
      );
      setProcessing(false);
    }
  }

  const isStaging = mode === 'staging';
  const secondaryLabel = isStaging ? 'সরাসরি রাখুন' : 'সরাসরি রিস্ক্যান';
  const primaryLabel = isStaging ? 'ক্রপ সেভ করুন' : 'ক্রপ করে রিস্ক্যান করুন';

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col overscroll-contain bg-slate-950 text-white"
      role="dialog"
      aria-modal="true"
      aria-label="ছবি ক্রপ ও রোটেট করুন"
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
        <div className="min-w-0">
          <h2 className="font-bangla truncate text-base font-semibold text-white">
            কার্ডটি ক্রপ ও সোজা করুন
          </h2>
          <p className="font-bangla truncate text-xs text-slate-400">
            এক ছবিতে একাধিক কার্ড থাকলে শুধু একটি কার্ড ক্রপ করুন
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          disabled={processing}
          aria-label="বাতিল করুন"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-300 transition-colors hover:bg-slate-800 hover:text-white disabled:opacity-50"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      {/* Cropper Stage */}
      <div className="relative flex-1 bg-slate-950">
        <Cropper
          image={imageSrc}
          crop={crop}
          zoom={zoom}
          rotation={rotation}
          aspect={undefined}
          onCropChange={setCrop}
          onZoomChange={setZoom}
          onRotationChange={setRotation}
          onCropComplete={onCropComplete}
          restrictPosition={false}
          objectFit="contain"
        />
      </div>

      {/* Controls */}
      <div className="space-y-3 border-t border-slate-800 bg-slate-900 px-4 py-3.5">
        {localError && (
          <p
            role="alert"
            className="font-bangla rounded-lg bg-rose-950/70 px-3 py-2 text-xs text-rose-300"
          >
            {localError}
          </p>
        )}

        <div className="mx-auto flex max-w-xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={processing}
              onClick={() => setRotation((r) => (r - 90 + 360) % 360)}
              className="font-bangla flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3.5 text-xs font-medium text-slate-100 transition-colors hover:bg-slate-700 disabled:opacity-50"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              বামে ৯০°
            </button>
            <button
              type="button"
              disabled={processing}
              onClick={() => setRotation((r) => (r + 90) % 360)}
              className="font-bangla flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3.5 text-xs font-medium text-slate-100 transition-colors hover:bg-slate-700 disabled:opacity-50"
            >
              <RotateCw className="h-4 w-4" aria-hidden="true" />
              ডানে ৯০°
            </button>
          </div>

          <label className="flex min-w-[140px] max-w-[220px] flex-1 items-center gap-2 text-xs text-slate-300">
            <ZoomIn className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
            <input
              type="range"
              min={1}
              max={3}
              step={0.1}
              value={zoom}
              onChange={(e) => setZoom(Number(e.target.value))}
              aria-label="জুম"
              className="w-full accent-emerald-500"
            />
          </label>
        </div>

        <div className="mx-auto grid max-w-xl grid-cols-1 gap-2.5 sm:grid-cols-2">
          <button
            type="button"
            disabled={processing}
            onClick={() => handleConfirm(true)}
            className="font-bangla flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-4 text-sm font-semibold text-slate-100 transition-colors hover:bg-slate-700 disabled:opacity-50"
          >
            {isStaging ? (
              <Check className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ScanLine className="h-4 w-4" aria-hidden="true" />
            )}
            {secondaryLabel}
          </button>

          <button
            type="button"
            disabled={processing}
            onClick={() => handleConfirm(false)}
            className="font-bangla flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-50"
          >
            {processing ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Crop className="h-4 w-4" aria-hidden="true" />
            )}
            {primaryLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
