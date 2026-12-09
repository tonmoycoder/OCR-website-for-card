import {
  cleanNameField,
  normalizeDob,
  normalizeExtractedData,
  normalizeIdNumber,
  toEnglishDigits,
  type ExtractedPersonData,
} from './normalize-bd-doc';

export interface OfflineOcrResult {
  data: ExtractedPersonData;
  rawTextEng: string;
  rawTextBen: string;
  elapsedMs: number;
  usedBanglaPass: boolean;
}

const BD_WORD_MAP: Record<string, string> = {
  'মোঃ': 'Md',
  'মো:': 'Md',
  'মোহাঃ': 'Md',
  'মোছাঃ': 'Mst',
  'মোছা:': 'Mst',
  'মহাঃ': 'Maha',
  'মুসাবত': 'Musabbat',
  'শ্রী': 'Sri',
  'নাইম': 'Naim',
  'নাঈম': 'Naim',
  'ইসলাম': 'Islam',
  'হোসেন': 'Hossain',
  'হোসাইন': 'Hossain',
  'খাতুন': 'Khatun',
  'আক্তার': 'Akter',
  'আখতার': 'Akter',
  'রহমান': 'Rahman',
  'আহমেদ': 'Ahmed',
  'উদ্দিন': 'Uddin',
  'উদ্দীন': 'Uddin',
  'আলী': 'Ali',
  'বেগম': 'Begum',
  'হক': 'Haque',
  'মিয়া': 'Mia',
  'মিয়া': 'Mia',
  'বদর': 'Badur',
  'ফরহাদ': 'Farhad',
  'সহিব': 'Sahib',
  'লাবনী': 'Laboni',
  'ফাতেমা': 'Fatema',
  'পারভীন': 'Parvin',
  'রওশনারা': 'Roushanara',
  'জান্নাতুল': 'Jannatul',
  'মাওয়া': 'Mawya',
  'মাওয়া': 'Mawya',
  'রোজা': 'Roza',
  'রাসেল': 'Rasel',
  'হাসিব': 'Hasib',
  'রেহেনা': 'Rehena',
  'হাবিবুর': 'Habibur',
  'জামিলা': 'Jamila',
  'মতিয়ার': 'Matiar',
  'মতিয়ার': 'Matiar',
  'আনারুল': 'Anarul',
  'চাঁদ': 'Chand',
  'মন্ডল': 'Mondol',
  'মণ্ডল': 'Mondol',
  'খোদেজা': 'Khodeja',
  'শেখ': 'Sheikh',
  'খান': 'Khan',
  'চৌধুরী': 'Chowdhury',
};

const BN_CONSONANTS: Record<string, string> = {
  'ক': 'k', 'খ': 'kh', 'গ': 'g', 'ঘ': 'gh', 'ঙ': 'ng',
  'চ': 'ch', 'ছ': 'chh', 'জ': 'j', 'ঝ': 'jh', 'ঞ': 'n',
  'ট': 't', 'ঠ': 'th', 'ড': 'd', 'ঢ': 'dh', 'ণ': 'n',
  'ত': 't', 'থ': 'th', 'দ': 'd', 'ধ': 'dh', 'ন': 'n',
  'প': 'p', 'ফ': 'f', 'ব': 'b', 'ভ': 'bh', 'ম': 'm',
  'য': 'j', 'র': 'r', 'ল': 'l', 'শ': 'sh', 'ষ': 'sh',
  'স': 's', 'হ': 'h', 'ড়': 'r', 'ড়': 'r', 'ঢ়': 'rh', 'ঢ়': 'rh',
  'য়': 'y', 'য়': 'y', 'ৎ': 't',
};

const BN_INDEP_VOWELS: Record<string, string> = {
  'অ': 'a', 'আ': 'a', 'ই': 'i', 'ঈ': 'i', 'উ': 'u', 'ঊ': 'u',
  'ঋ': 'ri', 'এ': 'e', 'ঐ': 'oi', 'ও': 'o', 'ঔ': 'ou',
};

const BN_MATRAS: Record<string, string> = {
  'া': 'a', 'ি': 'i', 'ী': 'i', 'ু': 'u', 'ূ': 'u',
  'ৃ': 'ri', 'ে': 'e', 'ৈ': 'oi', 'ো': 'o', 'ৌ': 'ou',
};

function transliterateWordPhonetic(word: string): string {
  const chars = Array.from(word);
  let out = '';
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    const next = chars[i + 1];

    if (BN_INDEP_VOWELS[ch]) {
      out += BN_INDEP_VOWELS[ch];
      continue;
    }

    if (BN_CONSONANTS[ch]) {
      out += BN_CONSONANTS[ch];
      if (next === '্') {
        i += 1; // suppress inherent vowel in conjunct
      } else if (next && BN_MATRAS[next]) {
        out += BN_MATRAS[next];
        i += 1;
      } else if (next && !['ং', 'ঃ', 'ঁ'].includes(next) && i < chars.length - 1) {
        out += 'a';
      }
      continue;
    }

    if (ch === 'ং') out += 'ng';
    else if (ch === 'ঃ') out += 'h';
    else if (ch === 'ঁ') out += 'n';
    else if (/[a-zA-Z0-9]/.test(ch)) out += ch;
  }

  if (!out) return '';
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/**
 * Transliterates a Bangla name into standard Bangladeshi English spelling.
 */
export function transliterateBanglaToEnglish(banglaName: string): string {
  const cleaned = cleanNameField(banglaName);
  if (!cleaned) return '';

  return cleaned
    .split(/\s+/)
    .map((token) => {
      const normalized = token.replace(/[.,।]+$/g, '');
      if (BD_WORD_MAP[token]) return BD_WORD_MAP[token];
      if (BD_WORD_MAP[normalized]) return BD_WORD_MAP[normalized];
      return transliterateWordPhonetic(normalized);
    })
    .filter(Boolean)
    .join(' ')
    .toUpperCase();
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

  // Adaptive contrast stretch using 2nd and 98th luminance percentiles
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

  // Integral image for fast local adaptive thresholding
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
 * Merges Dual-Pass Tesseract outputs (Pass 1 English + Pass 2 Bangla+English) into structured BD document fields.
 */
export function mergeDualPassOcrResults(
  engText: string,
  benEngText: string,
  padZero = true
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

  // Extract English Name from Pass 1 (or Pass 2)
  let englishName = '';
  for (const lines of [engLines, benLines]) {
    for (let i = 0; i < lines.length; i += 1) {
      const m = lines[i].match(/^Name\s*[:\-]?\s*(.+)$/i);
      if (m?.[1] && /[A-Za-z]{2,}/.test(m[1])) {
        englishName = cleanNameField(m[1]);
        break;
      }
      if (/^Name\s*[:\-]?$/i.test(lines[i]) && lines[i + 1] && /[A-Za-z]{2,}/.test(lines[i + 1])) {
        englishName = cleanNameField(lines[i + 1]);
        break;
      }
    }
    if (englishName) break;
  }
  if (!englishName) {
    const upperLine = engLines.find(
      (l) =>
        /^[A-Z][A-Z.\s]{4,42}$/.test(l) &&
        !/NATIONAL|REPUBLIC|BANGLADESH|GOVERNMENT|CARD|BIRTH|DATE|NID|OFFICE|REGISTRAR/.test(l)
    );
    if (upperLine) englishName = cleanNameField(upperLine);
  }

  // Extract Bangla Name, Father, Mother from Pass 2 (ben+eng)
  let banglaName = '';
  let fatherName = '';
  let motherName = '';

  const hasBanglaChars = (s: string) => /[\u0980-\u09FF]/.test(s);

  for (let i = 0; i < benLines.length; i += 1) {
    const line = benLines[i];
    if (!banglaName && /^(?:নাম|Name)\s*[:ঃ\-]?/i.test(line)) {
      const candidate = cleanNameField(line) || (benLines[i + 1] ? cleanNameField(benLines[i + 1]) : '');
      if (candidate && hasBanglaChars(candidate)) {
        banglaName = candidate;
      }
    } else if (!fatherName && /^(?:পিতার নাম|পিতা|Father(?:'s Name)?)\s*[:ঃ\-]?/i.test(line)) {
      const candidate = cleanNameField(line) || (benLines[i + 1] ? cleanNameField(benLines[i + 1]) : '');
      if (candidate && !/^(?:জন্ম|জাতীয়|Nationality)/i.test(candidate)) {
        fatherName = candidate;
      }
    } else if (!motherName && /^(?:মাতার নাম|মাতা|Mother(?:'s Name)?)\s*[:ঃ\-]?/i.test(line)) {
      const candidate = cleanNameField(line) || (benLines[i + 1] ? cleanNameField(benLines[i + 1]) : '');
      if (candidate && !/^(?:জন্ম|জাতীয়|Nationality)/i.test(candidate)) {
        motherName = candidate;
      }
    }
  }

  // Fallback Bangla name line if label missed
  if (!banglaName) {
    const bnLine = benLines.find(
      (l) =>
        hasBanglaChars(l) &&
        /(?:মোঃ|মোছাঃ|মহাঃ|শ্রী)/.test(l) &&
        !/(?:পিতা|মাতা|গণপ্রজাতন্ত্রী|সরকার|পরিচয়পত্র|নিবন্ধন|জন্ম)/.test(l)
    );
    if (bnLine) banglaName = cleanNameField(bnLine);
  }

  let isEnglishNameGenerated = false;
  if (!englishName && banglaName) {
    englishName = transliterateBanglaToEnglish(banglaName);
    isEnglishNameGenerated = Boolean(englishName);
  }

  const combinedText = `${engText}\n${benEngText}`;
  const documentType =
    idNumber.length === 17 && !/NID|National ID/i.test(combinedText)
      ? /Birth Registration/i.test(combinedText)
        ? 'BIRTH_CERT_DIGITAL'
        : 'BIRTH_CERT_OLD'
      : idNumber.length === 10 || /NID|National ID/i.test(combinedText)
        ? 'NID'
        : 'UNKNOWN';

  const result = normalizeExtractedData(
    {
      documentType,
      banglaName,
      englishName,
      isEnglishNameGenerated,
      fatherName,
      motherName,
      dob,
      idNumber,
    },
    padZero
  );

  result.warnings = [
    'অফলাইন Dual-Pass OCR (Tesseract ben+eng) ব্যবহার করা হয়েছে—সব তথ্য ভালোভাবে যাচাই ও প্রয়োজনমতো এডিট করে নিন।',
    ...result.warnings,
  ];

  return result;
}

export function parseOfflineOcrText(
  rawText: string,
  padZero = true
): ExtractedPersonData {
  return mergeDualPassOcrResults(rawText, rawText, padZero);
}

export async function runOfflineTesseractOcr(
  imageBlob: Blob,
  padZero = true,
  onProgress?: (pct: number, stage?: string) => void
): Promise<OfflineOcrResult> {
  const t0 = performance.now();
  onProgress?.(5, 'ছবি প্রি-প্রসেস করা হচ্ছে (2x আপস্কেল ও নয়েজ ক্লিন)...');

  const preprocessedCanvas = await preprocessForOfflineOcr(imageBlob);
  const { createWorker } = await import('tesseract.js');

  // Pass 1: Crisp English & Digit extraction (0% -> 45%)
  let rawTextEng = '';
  onProgress?.(10, 'Pass 1: ইংরেজি ও নম্বর স্ক্যান (eng)...');
  const engWorker = await createWorker('eng', 1, {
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

  // Pass 2: Bangla + English keyword extraction (45% -> 100%)
  let rawTextBen = '';
  let usedBanglaPass = false;
  onProgress?.(50, 'Pass 2: বাংলা নাম ও পিতা-মাতা স্ক্যান (ben+eng)...');
  try {
    const benWorker = await createWorker('ben+eng', 1, {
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
    // Keep Pass 1 results cleanly if ben traineddata fails offline
    usedBanglaPass = false;
  }

  onProgress?.(100, 'সম্পন্ন');
  const data = mergeDualPassOcrResults(rawTextEng, rawTextBen, padZero);

  return {
    data,
    rawTextEng,
    rawTextBen,
    elapsedMs: Math.round(performance.now() - t0),
    usedBanglaPass,
  };
}
