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

const MAX_DIMENSION = 1500;
const JPEG_QUALITY = 0.88;
const SOFT_MAX_BYTES = 450 * 1024; // Target 180KB-380KB; step down gently only if huge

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
  const img = await loadImage(imageSrc);
  const normalizedRotation = ((rotation % 360) + 360) % 360;
  const rotatedBox = getRotatedSize(img.naturalWidth, img.naturalHeight, normalizedRotation);

  // Step 1: Draw rotated source image with high-quality smoothing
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
  rotCtx.translate(rotCanvas.width / 2, rotCanvas.height / 2);
  rotCtx.rotate((normalizedRotation * Math.PI) / 180);
  rotCtx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);

  // Step 2: Determine crop area on rotated image (keep full borders unless user cropped)
  const sx = cropArea ? Math.max(0, Math.round(cropArea.x)) : 0;
  const sy = cropArea ? Math.max(0, Math.round(cropArea.y)) : 0;
  const sw = cropArea
    ? Math.min(rotCanvas.width - sx, Math.round(cropArea.width))
    : rotCanvas.width;
  const sh = cropArea
    ? Math.min(rotCanvas.height - sy, Math.round(cropArea.height))
    : rotCanvas.height;

  // Step 3: Scale down only if longer than 1500px (never below 1400px for large docs)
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

  // Step 4: Export crisp JPEG at quality 0.88 (target 180KB-380KB, never over-compressed WebP)
  let quality = JPEG_QUALITY;
  let blob = await canvasToJpegBlob(outCanvas, quality);
  while (blob.size > SOFT_MAX_BYTES && quality > 0.76) {
    quality = Math.max(0.76, Number((quality - 0.04).toFixed(2)));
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
}
