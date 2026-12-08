'use client';

import { useCallback, useState } from 'react';
import Cropper, { type Area } from 'react-easy-crop';
import { RotateCcw, RotateCw, Crop, ScanLine, X, Loader2, ZoomIn } from 'lucide-react';
import { processImageForScan, type ProcessedImageResult } from '@/lib/image-utils';

interface CropModalProps {
  imageSrc: string;
  onCancel: () => void;
  onScanReady: (processed: ProcessedImageResult) => void;
}

export function CropModal({ imageSrc, onCancel, onScanReady }: CropModalProps) {
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [croppedAreaPixels, setCroppedAreaPixels] = useState<Area | null>(null);
  const [processing, setProcessing] = useState(false);
  const [localError, setLocalError] = useState('');

  const onCropComplete = useCallback((_area: Area, areaPixels: Area) => {
    setCroppedAreaPixels(areaPixels);
  }, []);

  async function handleConfirm(skipCrop: boolean) {
    setProcessing(true);
    setLocalError('');
    try {
      const processed = await processImageForScan(
        imageSrc,
        rotation,
        skipCrop ? null : croppedAreaPixels
      );
      onScanReady(processed);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'ছবি প্রসেস করা যায়নি।');
      setProcessing(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-slate-950 text-white"
      role="dialog"
      aria-modal="true"
      aria-label="ছবি ক্রপ ও রোটেট করুন"
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <div>
          <h2 className="font-bangla text-base font-semibold text-white">
            কার্ডটি ক্রপ ও সোজা করুন
          </h2>
          <p className="font-bangla text-xs text-slate-400">
            এক ছবিতে একাধিক কার্ড থাকলে শুধু একটি কার্ড ক্রপ করুন
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          disabled={processing}
          aria-label="বাতিল করুন"
          className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-50"
        >
          <X className="h-5 w-5" />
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
      <div className="border-t border-slate-800 bg-slate-900 px-4 py-3.5 space-y-3">
        {localError && (
          <p className="font-bangla rounded-lg bg-rose-950/70 px-3 py-2 text-xs text-rose-300">
            {localError}
          </p>
        )}

        <div className="mx-auto flex max-w-xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={processing}
              onClick={() => setRotation((r) => (r - 90 + 360) % 360)}
              className="font-bangla flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3.5 text-xs font-medium text-slate-100 hover:bg-slate-700 disabled:opacity-50"
            >
              <RotateCcw className="h-4 w-4" />
              বামে ৯০°
            </button>
            <button
              type="button"
              disabled={processing}
              onClick={() => setRotation((r) => (r + 90) % 360)}
              className="font-bangla flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3.5 text-xs font-medium text-slate-100 hover:bg-slate-700 disabled:opacity-50"
            >
              <RotateCw className="h-4 w-4" />
              ডানে ৯০°
            </button>
          </div>

          <label className="flex flex-1 min-w-[140px] max-w-[220px] items-center gap-2 text-xs text-slate-300">
            <ZoomIn className="h-4 w-4 shrink-0 text-slate-400" />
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
            className="font-bangla flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-4 text-sm font-semibold text-slate-100 hover:bg-slate-700 disabled:opacity-50"
          >
            <ScanLine className="h-4 w-4" />
            সরাসরি স্ক্যান (Skip Crop)
          </button>

          <button
            type="button"
            disabled={processing}
            onClick={() => handleConfirm(false)}
            className="font-bangla flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {processing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Crop className="h-4 w-4" />
            )}
            ক্রপ করে স্ক্যান করুন
          </button>
        </div>
      </div>
    </div>
  );
}
