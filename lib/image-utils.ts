export interface CropAreaPixels {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ProcessedImageResult {
  blob: Blob;
  base64: string;
  mimeType: 'image/jpeg';
  width: number;
  height: number;
  sizeBytes: number;
}

const MAX_DIMENSION = 1600;
const TARGET_MAX_BYTES = 350 * 1024;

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

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('ছবি কম্প্রেস করতে সমস্যা হয়েছে।'));
          return;
        }
        resolve(blob);
      },
      'image/jpeg',
      quality
    );
  });
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = res.indexOf(',');
      resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
    };
    reader.onerror = () => reject(new Error('ছবি রূপান্তর করতে সমস্যা হয়েছে।'));
    reader.readAsDataURL(blob);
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
  const sw = cropArea ? Math.min(rotCanvas.width - sx, Math.round(cropArea.width)) : rotCanvas.width;
  const sh = cropArea ? Math.min(rotCanvas.height - sy, Math.round(cropArea.height)) : rotCanvas.height;

  // Step 3: Scale down to <= 1600px on longest side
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

  // Step 4: Compress JPEG starting at 0.85, stepping down if > 350KB
  let quality = 0.85;
  let blob = await canvasToBlob(outCanvas, quality);
  while (blob.size > TARGET_MAX_BYTES && quality > 0.5) {
    quality = Math.max(0.5, quality - 0.1);
    blob = await canvasToBlob(outCanvas, quality);
  }

  const base64 = await blobToBase64(blob);

  return {
    blob,
    base64,
    mimeType: 'image/jpeg',
    width: outWidth,
    height: outHeight,
    sizeBytes: blob.size,
  };
}
