export interface CropAreaPixels {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ProcessedImageResult {
  blob: Blob;
  previewUrl: string;
  mimeType: 'image/jpeg';
  width: number;
  height: number;
  sizeBytes: number;
}

const MAX_DIMENSION = 1600;
const JPEG_QUALITY = 0.92;
const SOFT_MAX_BYTES = 1200 * 1024; // 1.2 MB soft cap so normal cards stay at exact 0.92 well below 4 MB /api/scan limit
const MIN_JPEG_QUALITY = 0.84;

export const COMPRESS_CONFIG = {
  maxDimension: MAX_DIMENSION,
  jpegQuality: JPEG_QUALITY,
  softMaxBytes: SOFT_MAX_BYTES,
} as const;

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('ছবিটি লোড করা যায়নি।'));
    img.src = src;
  });
}

async function loadOrientedSource(src: string): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const response = await fetch(src);
      const blob = await response.blob();
      const bitmap = await createImageBitmap(blob, {
        imageOrientation: 'from-image',
      });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback safely when browser omits createImageBitmap options or blob fetch fails
    }
  }

  const img = await loadHtmlImage(src);
  return {
    source: img,
    width: img.naturalWidth,
    height: img.naturalHeight,
    cleanup: () => {},
  };
}

function getRotatedSize(width: number, height: number, rotationDeg: number) {
  const rad = (rotationDeg * Math.PI) / 180;
  return {
    width: Math.abs(Math.cos(rad) * width) + Math.abs(Math.sin(rad) * height),
    height: Math.abs(Math.sin(rad) * width) + Math.abs(Math.cos(rad) * height),
  };
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (jpegBlob) => {
        if (!jpegBlob) {
          reject(new Error('ছবি কম্প্রেস করতে সমস্যা হয়েছে।'));
          return;
        }
        resolve(jpegBlob);
      },
      'image/jpeg',
      quality
    );
  });
}

export async function processImageForScan(
  imageSrc: string,
  rotation = 0,
  cropArea?: CropAreaPixels | null
): Promise<ProcessedImageResult> {
  const loaded = await loadOrientedSource(imageSrc);

  try {
    const normalizedRotation = ((rotation % 360) + 360) % 360;
    const rotatedBox = getRotatedSize(loaded.width, loaded.height, normalizedRotation);

    // Step 1: Draw EXIF-corrected rotated image with high-quality smoothing & subtle text-safe contrast lift
    const rotCanvas = document.createElement('canvas');
    rotCanvas.width = Math.round(rotatedBox.width);
    rotCanvas.height = Math.round(rotatedBox.height);
    const rotCtx = rotCanvas.getContext('2d');
    if (!rotCtx) {
      throw new Error('ব্রাউজার ক্যানভাস সাপোর্ট করছে না।');
    }

    rotCtx.fillStyle = '#ffffff';
    rotCtx.fillRect(0, 0, rotCanvas.width, rotCanvas.height);
    rotCtx.imageSmoothingEnabled = true;
    rotCtx.imageSmoothingQuality = 'high';
    if ('filter' in rotCtx) {
      rotCtx.filter = 'contrast(1.06) saturate(1.02)';
    }
    rotCtx.save();
    rotCtx.translate(rotCanvas.width / 2, rotCanvas.height / 2);
    rotCtx.rotate((normalizedRotation * Math.PI) / 180);
    rotCtx.drawImage(loaded.source, -loaded.width / 2, -loaded.height / 2);
    rotCtx.restore();
    if ('filter' in rotCtx) {
      rotCtx.filter = 'none';
    }

    // Step 2: Determine crop area on upright rotated image (keep full borders unless user cropped)
    const sx = cropArea ? Math.max(0, Math.round(cropArea.x)) : 0;
    const sy = cropArea ? Math.max(0, Math.round(cropArea.y)) : 0;
    const sw = cropArea
      ? Math.min(rotCanvas.width - sx, Math.round(cropArea.width))
      : rotCanvas.width;
    const sh = cropArea
      ? Math.min(rotCanvas.height - sy, Math.round(cropArea.height))
      : rotCanvas.height;

    // Step 3: Scale longest edge to 1600px (crisp A4 Bangla certificates & NID matras, lightweight upload)
    const longestSide = Math.max(sw, sh);
    const scale = longestSide > MAX_DIMENSION ? MAX_DIMENSION / longestSide : 1;
    const outWidth = Math.max(1, Math.round(sw * scale));
    const outHeight = Math.max(1, Math.round(sh * scale));

    const outCanvas = document.createElement('canvas');
    outCanvas.width = outWidth;
    outCanvas.height = outHeight;
    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) {
      throw new Error('ব্রাউজার ক্যানভাস সাপোর্ট করছে না।');
    }
    outCtx.fillStyle = '#ffffff';
    outCtx.fillRect(0, 0, outWidth, outHeight);
    outCtx.imageSmoothingEnabled = true;
    outCtx.imageSmoothingQuality = 'high';
    outCtx.drawImage(rotCanvas, sx, sy, sw, sh, 0, 0, outWidth, outHeight);

    // Step 4: Export crisp JPEG at quality 0.92 (soft cap 1.2 MB, floor 0.84)
    let quality = JPEG_QUALITY;
    let blob = await canvasToJpegBlob(outCanvas, quality);
    while (blob.size > SOFT_MAX_BYTES && quality > MIN_JPEG_QUALITY) {
      quality = Math.max(MIN_JPEG_QUALITY, Number((quality - 0.02).toFixed(2)));
      blob = await canvasToJpegBlob(outCanvas, quality);
    }

    return {
      blob,
      previewUrl: URL.createObjectURL(blob),
      mimeType: 'image/jpeg',
      width: outWidth,
      height: outHeight,
      sizeBytes: blob.size,
    };
  } finally {
    loaded.cleanup();
  }
}
