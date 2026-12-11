import {
  cleanNameField,
  normalizeDob,
  normalizeExtractedData,
  normalizeIdNumber,
  toEnglishDigits,
  type ExtractedPersonData,
} from './normalize-bd-doc';
import {
  repairBrokenBanglaSpacing,
  transliterateBanglaNameToEnglish,
} from './transliterate';

export { transliterateBanglaNameToEnglish as transliterateBanglaToEnglish };

export interface OfflineOcrResult {
  data: ExtractedPersonData;
  rawTextEng: string;
  rawTextBen: string;
  elapsedMs: number;
  usedBanglaPass: boolean;
}

/**
 * Fixes common OCR character confusions inside numeric ID / date tokens.
 */
export function repairNumericOcrConfusions(token: string): string {
  return toEnglishDigits(token)
    .replace(/[OoQD]/g, '0')
    .replace(/[Il|!]/g, '1')
    .replace(/[Zz]/g, '2')
    .replace(/[Ss$]/g, '5')
    .replace(/G/g, '6')
    .replace(/B/g, '8');
}

/**
 * Applies adaptive contrast stretching and local luminance binarization to RGBA pixel data
 * to strip NID guilloche watermarks and gray paper noise while preserving Bangla matras.
 */
export function binarizeGrayscaleBuffer(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): Uint8ClampedArray {
  const total = width * height;
  const lum = new Uint8Array(total);
  const hist = new Uint32Array(256);

  for (let i = 0; i < total; i += 1) {
    const idx = i * 4;
    const y = Math.round(
      0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2]
    );
    lum[i] = y;
    hist[y] += 1;
  }

  const lowTarget = Math.floor(total * 0.02);
  const highTarget = Math.floor(total * 0.98);
  let acc = 0;
  let pLow = 0;
  let pHigh = 255;
  let foundLow = false;
  for (let v = 0; v < 256; v += 1) {
    acc += hist[v];
    if (!foundLow && acc >= lowTarget) {
      pLow = v;
      foundLow = true;
    }
    if (acc >= highTarget) {
      pHigh = v;
      break;
    }
  }
  const span = Math.max(16, pHigh - pLow);

  const stretched = new Uint8Array(total);
  for (let i = 0; i < total; i += 1) {
    const val = Math.round(((lum[i] - pLow) * 255) / span);
    stretched[i] = val < 0 ? 0 : val > 255 ? 255 : val;
  }

  const integral = new Float64Array((width + 1) * (height + 1));
  const rowStride = width + 1;
  for (let y = 1; y <= height; y += 1) {
    let rowSum = 0;
    for (let x = 1; x <= width; x += 1) {
      rowSum += stretched[(y - 1) * width + (x - 1)];
      integral[y * rowStride + x] = integral[(y - 1) * rowStride + x] + rowSum;
    }
  }

  const radius = Math.max(10, Math.floor(Math.min(width, height) / 28));
  const out = new Uint8ClampedArray(rgba.length);

  for (let y = 0; y < height; y += 1) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height - 1, y + radius);
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width - 1, x + radius);
      const count = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        integral[(y1 + 1) * rowStride + (x1 + 1)] -
        integral[y0 * rowStride + (x1 + 1)] -
        integral[(y1 + 1) * rowStride + x0] +
        integral[y0 * rowStride + x0];
      const localMean = sum / count;
      const px = stretched[y * width + x];
      const binary = px < localMean * 0.86 && px < 195 ? 0 : 255;

      const idx = (y * width + x) * 4;
      out[idx] = binary;
      out[idx + 1] = binary;
      out[idx + 2] = binary;
      out[idx + 3] = 255;
    }
  }

  return out;
}

/**
 * Upscales the document image 2x onto an offscreen canvas and applies adaptive contrast
 * stretching + binarization to make Bangla conjuncts/matras crisp for Tesseract.
 */
export async function preprocessForOfflineOcr(
  imageBlob: Blob
): Promise<HTMLCanvasElement> {
  const objectUrl = URL.createObjectURL(imageBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('অফলাইন OCR-এর জন্য ছবি লোড করা যায়নি।'));
      el.src = objectUrl;
    });

    const maxUpscaledSide = 2800;
    const targetScale = Math.min(2, maxUpscaledSide / Math.max(img.naturalWidth, img.naturalHeight));
    const scale = Math.max(1, targetScale);
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('ব্রাউজার ক্যানভাস সাপোর্ট করছে না।');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);

    const imageData = ctx.getImageData(0, 0, width, height);
    const binarized = binarizeGrayscaleBuffer(imageData.data, width, height);
    imageData.data.set(binarized);
    ctx.putImageData(imageData, 0, 0);

    return canvas;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function extractIdCandidatesFromText(text: string): string {
  const lines = text.split(/\r?\n/);
  const candidates: string[] = [];

  for (const line of lines) {
    const isLikelyIdLine =
      /(?:NID|ID\s*No|Birth\s*Registration|জন্ম\s*নিবন্ধন|পরিচিতি|^\s*[\d০-৯OlISBZ\s|.\-]{10,28}\s*$)/i.test(
        line
      );
    const source = isLikelyIdLine ? repairNumericOcrConfusions(line) : toEnglishDigits(line);
    const matches = source.match(/\b\d[\d\s\-|]{8,24}\d\b/g) ?? [];
    for (const m of matches) {
      const digits = normalizeIdNumber(m);
      if ([10, 13, 17].includes(digits.length)) {
        candidates.push(digits);
      }
    }
  }

  return (
    candidates.find((d) => d.length === 17) ??
    candidates.find((d) => d.length === 13) ??
    candidates.find((d) => d.length === 10) ??
    ''
  );
}

function extractDobFromText(text: string): string {
  const repaired = text
    .split(/\r?\n/)
    .map((line) =>
      /(?:Birth|DOB|জন্ম\s*তারিখ)/i.test(line)
        ? toEnglishDigits(line)
            .replace(/(?<=\d)[Oo]|[Oo](?=\d)/g, '0')
            .replace(/(?<=\d)[Il]|[Il](?=\d)/g, '1')
        : toEnglishDigits(line)
    )
    .join('\n');

  const match = repaired.match(
    /\b(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4}|\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{4})\b/i
  );
  return match?.[1] ?? '';
}

/**
 * Merges Dual-Pass Tesseract outputs (Pass 1 English + Pass 2 Bangla+English) into 8-field BD document data.
 */
export function mergeDualPassOcrResults(
  engText: string,
  benEngText: string,
  padZero = true,
  includeParentEnglish = true
): ExtractedPersonData {
  const engLines = engText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const benLines = benEngText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const idNumber =
    extractIdCandidatesFromText(engText) || extractIdCandidatesFromText(benEngText);

  const rawDob = extractDobFromText(engText) || extractDobFromText(benEngText);
  const dob = rawDob ? normalizeDob(rawDob, padZero) : '';

  const hasBanglaChars = (s: string) => /[\u0980-\u09FF]/.test(s);

  let englishName = '';
  let fatherNameEnglish = '';
  let motherNameEnglish = '';

  for (const lines of [engLines, benLines]) {
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const next = lines[i + 1] ?? '';

      if (!englishName && /^Name\s*[:\-]?/i.test(line)) {
        const val = cleanNameField(line) || cleanNameField(next);
        if (val && /[A-Za-z]{2,}/.test(val) && !hasBanglaChars(val)) {
          englishName = val;
        }
      } else if (!fatherNameEnglish && /^Father(?:'s Name)?\s*[:\-]?/i.test(line)) {
        const val = cleanNameField(line) || cleanNameField(next);
        if (val && /[A-Za-z]{2,}/.test(val) && !hasBanglaChars(val)) {
          fatherNameEnglish = val;
        }
      } else if (!motherNameEnglish && /^Mother(?:'s Name)?\s*[:\-]?/i.test(line)) {
        const val = cleanNameField(line) || cleanNameField(next);
        if (val && /[A-Za-z]{2,}/.test(val) && !hasBanglaChars(val)) {
          motherNameEnglish = val;
        }
      }
    }
  }

  if (!englishName) {
    const upperLine = engLines.find(
      (l) =>
        /^[A-Z][A-Z.\s]{4,42}$/.test(l) &&
        !/NATIONAL|REPUBLIC|BANGLADESH|GOVERNMENT|CARD|BIRTH|DATE|NID|OFFICE|REGISTRAR/.test(l)
    );
    if (upperLine) englishName = cleanNameField(upperLine);
  }

  let banglaName = '';
  let fatherNameBangla = '';
  let motherNameBangla = '';

  for (let i = 0; i < benLines.length; i += 1) {
    const line = benLines[i];
    if (!banglaName && /^(?:নাম|Name)\s*[:ঃ\-]?/i.test(line)) {
      const candidate =
        cleanNameField(line) || (benLines[i + 1] ? cleanNameField(benLines[i + 1]) : '');
      if (candidate && hasBanglaChars(candidate)) {
        banglaName = repairBrokenBanglaSpacing(candidate);
      }
    } else if (!fatherNameBangla && /^(?:পিতার নাম|পিতা)\s*[:ঃ\-]?/.test(line)) {
      const candidate =
        cleanNameField(line) || (benLines[i + 1] ? cleanNameField(benLines[i + 1]) : '');
      if (candidate && hasBanglaChars(candidate) && !/^(?:জন্ম|জাতীয়)/.test(candidate)) {
        fatherNameBangla = repairBrokenBanglaSpacing(candidate);
      }
    } else if (!motherNameBangla && /^(?:মাতার নাম|মাতা)\s*[:ঃ\-]?/.test(line)) {
      const candidate =
        cleanNameField(line) || (benLines[i + 1] ? cleanNameField(benLines[i + 1]) : '');
      if (candidate && hasBanglaChars(candidate) && !/^(?:জন্ম|জাতীয়)/.test(candidate)) {
        motherNameBangla = repairBrokenBanglaSpacing(candidate);
      }
    }
  }

  if (!banglaName) {
    const bnLine = benLines.find(
      (l) =>
        hasBanglaChars(l) &&
        /(?:মোঃ|মোছাঃ|মহাঃ|শ্রী)/.test(l) &&
        !/(?:পিতা|মাতা|গণপ্রজাতন্ত্রী|সরকার|পরিচয়পত্র|নিবন্ধন|জন্ম)/.test(l)
    );
    if (bnLine) banglaName = repairBrokenBanglaSpacing(cleanNameField(bnLine));
  }

  const combinedText = `${engText}\n${benEngText}`;
  const unionMatch =
    combinedText
      .split(/\r?\n/)
      .find((l) => /ইউনিয়ন|Union|বেগমপুর|begampur/i.test(l))
      ?.trim() ?? '';
  const documentType =
    idNumber.length === 17 && !/NID|National ID/i.test(combinedText)
      ? /Birth Registration/i.test(combinedText)
        ? 'BIRTH_CERT_DIGITAL'
        : 'BIRTH_CERT_OLD'
      : idNumber.length === 10 || /NID|National ID/i.test(combinedText)
        ? 'NID'
        : 'UNKNOWN';

  // normalizeExtractedData runs double-layer transliteration for Person, Father, and Mother!
  const result = normalizeExtractedData(
    {
      documentType,
      unionName: unionMatch,
      banglaName,
      englishName,
      isEnglishNameGenerated: !englishName && Boolean(banglaName),
      fatherNameBangla,
      fatherNameEnglish,
      isFatherEnglishGenerated: !fatherNameEnglish && Boolean(fatherNameBangla),
      motherNameBangla,
      motherNameEnglish,
      isMotherEnglishGenerated: !motherNameEnglish && Boolean(motherNameBangla),
      dob,
      idNumber,
    },
    { padZero, includeParentEnglish }
  );

  result.warnings = [
    'অফলাইন Dual-Pass OCR (Tesseract ben+eng) ব্যবহার করা হয়েছে—সব তথ্য ভালোভাবে যাচাই ও প্রয়োজনমতো এডিট করে নিন।',
    ...result.warnings,
  ];

  return result;
}

export function parseOfflineOcrText(
  rawText: string,
  padZero = true,
  includeParentEnglish = true
): ExtractedPersonData {
  return mergeDualPassOcrResults(rawText, rawText, padZero, includeParentEnglish);
}

export async function runOfflineTesseractOcr(
  imageBlob: Blob,
  padZero = true,
  onProgress?: (pct: number, stage?: string) => void,
  includeParentEnglish = true
): Promise<OfflineOcrResult> {
  const t0 = performance.now();
  onProgress?.(5, 'ছবি প্রি-প্রসেস করা হচ্ছে (2x আপস্কেল ও নয়েজ ক্লিন)...');

  const preprocessedCanvas = await preprocessForOfflineOcr(imageBlob);
  const { createWorker } = await import('tesseract.js');

  const workerConfig = {
    langPath: 'https://tessdata.projectnaptha.com/4.0.0',
    cacheMethod: 'write',
  };

  // Pass 1: Crisp English & Digit extraction (0% -> 45%)
  let rawTextEng = '';
  onProgress?.(10, 'Pass 1: ইংরেজি ও নম্বর স্ক্যান (eng)...');
  const engWorker = await createWorker('eng', 1, {
    ...workerConfig,
    logger: (msg) => {
      if (msg.status === 'recognizing text' && typeof msg.progress === 'number') {
        onProgress?.(10 + Math.round(msg.progress * 35), 'Pass 1: ইংরেজি ও নম্বর স্ক্যান...');
      }
    },
  });
  try {
    const res1 = await engWorker.recognize(preprocessedCanvas);
    rawTextEng = res1.data.text || '';
  } finally {
    await engWorker.terminate();
  }

  // Pass 2: Bangla + English keyword extraction (45% -> 100%, IndexedDB cached)
  let rawTextBen = '';
  let usedBanglaPass = false;
  onProgress?.(50, 'Pass 2: বাংলা নাম ও পিতা-মাতা স্ক্যান (ben+eng)...');
  try {
    const benWorker = await createWorker('ben+eng', 1, {
      ...workerConfig,
      logger: (msg) => {
        if (msg.status === 'recognizing text' && typeof msg.progress === 'number') {
          onProgress?.(
            50 + Math.round(msg.progress * 48),
            'Pass 2: বাংলা ও ইংরেজি স্ক্যান (ben+eng)...'
          );
        }
      },
    });
    try {
      const res2 = await benWorker.recognize(preprocessedCanvas);
      rawTextBen = res2.data.text || '';
      usedBanglaPass = true;
    } finally {
      await benWorker.terminate();
    }
  } catch {
    usedBanglaPass = false;
  }

  onProgress?.(100, 'সম্পন্ন');
  const data = mergeDualPassOcrResults(
    rawTextEng,
    rawTextBen,
    padZero,
    includeParentEnglish
  );

  return {
    data,
    rawTextEng,
    rawTextBen,
    elapsedMs: Math.round(performance.now() - t0),
    usedBanglaPass,
  };
}
