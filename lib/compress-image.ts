export interface CropAreaPixels {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ProcessedImageResult {
  blob: Blob;
  previewUrl: string;
  mimeType: 'image/webp' | 'image/jpeg';
  width: number;
  height: number;
  sizeBytes: number;
}

const MAX_DIMENSION = 1280;
const INITIAL_QUALITY = 0.80;
const TARGET_MAX_BYTES = 180 * 1024; // Keep strictly under 200KB (aiming 80-150KB)

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('ছবিটি লোড করা যায়নি।'));
    img.src = src;
  });
}

function getRotatedSize(width: number, height: number, rotationDeg: number) {
  const rad = (rotationDeg * Math.PI) / 180;
  return {
    width: Math.abs(Math.cos(rad) * width) + Math.abs(Math.sin(rad) * height),
    height: Math.abs(Math.sin(rad) * width) + Math.abs(Math.cos(rad) * height),
  };
}

function canvasToBlobWithFallback(
  canvas: HTMLCanvasElement,
  quality: number
): Promise<{ blob: Blob; mimeType: 'image/webp' | 'image/jpeg' }> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (webpBlob) => {
        if (webpBlob && webpBlob.type === 'image/webp') {
          resolve({ blob: webpBlob, mimeType: 'image/webp' });
          return;
        }
        canvas.toBlob(
          (jpegBlob) => {
            if (!jpegBlob) {
              reject(new Error('ছবি কম্প্রেস করতে সমস্যা হয়েছে।'));
              return;
            }
            resolve({ blob: jpegBlob, mimeType: 'image/jpeg' });
          },
          'image/jpeg',
          quality
        );
      },
      'image/webp',
      quality
    );
  });
}

export async function processImageForScan(
  imageSrc: string,
  rotation = 0,
  cropArea?: CropAreaPixels | null
): Promise<ProcessedImageResult> {
  const img = await loadImage(imageSrc);
  const normalizedRotation = ((rotation % 360) + 360) % 360;
  const rotatedBox = getRotatedSize(img.naturalWidth, img.naturalHeight, normalizedRotation);

  // Step 1: Draw rotated source image
  const rotCanvas = document.createElement('canvas');
  rotCanvas.width = Math.round(rotatedBox.width);
  rotCanvas.height = Math.round(rotatedBox.height);
  const rotCtx = rotCanvas.getContext('2d');
  if (!rotCtx) {
    throw new Error('ব্রাউজার ক্যানভাস সাপোর্ট করছে না।');
  }

  rotCtx.fillStyle = '#ffffff';
  rotCtx.fillRect(0, 0, rotCanvas.width, rotCanvas.height);
  rotCtx.translate(rotCanvas.width / 2, rotCanvas.height / 2);
  rotCtx.rotate((normalizedRotation * Math.PI) / 180);
  rotCtx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);

  // Step 2: Determine crop area on rotated image
  const sx = cropArea ? Math.max(0, Math.round(cropArea.x)) : 0;
  const sy = cropArea ? Math.max(0, Math.round(cropArea.y)) : 0;
  const sw = cropArea
    ? Math.min(rotCanvas.width - sx, Math.round(cropArea.width))
    : rotCanvas.width;
  const sh = cropArea
    ? Math.min(rotCanvas.height - sy, Math.round(cropArea.height))
    : rotCanvas.height;

  // Step 3: Scale down to <= 1150px on longest side
  const scale = Math.min(1, MAX_DIMENSION / Math.max(sw, sh));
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
  outCtx.drawImage(rotCanvas, sx, sy, sw, sh, 0, 0, outWidth, outHeight);

  // Step 4: Export WebP (fallback JPEG) at quality 0.76, stepping down only if > 180KB
  let quality = INITIAL_QUALITY;
  let result = await canvasToBlobWithFallback(outCanvas, quality);
  while (result.blob.size > TARGET_MAX_BYTES && quality > 0.5) {
    quality = Math.max(0.5, Number((quality - 0.1).toFixed(2)));
    result = await canvasToBlobWithFallback(outCanvas, quality);
  }

  return {
    blob: result.blob,
    previewUrl: URL.createObjectURL(result.blob),
    mimeType: result.mimeType,
    width: outWidth,
    height: outHeight,
    sizeBytes: result.blob.size,
  };
}
