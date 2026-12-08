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
  rawText: string;
  elapsedMs: number;
}

export function parseOfflineOcrText(
  rawText: string,
  padZero = true
): ExtractedPersonData {
  const normalizedText = toEnglishDigits(rawText);
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // Extract ID number (17, 13, or 10 digits)
  const idMatches = normalizedText.match(/\b\d[\d\s\-|]{8,24}\d\b/g) ?? [];
  const candidateIds = idMatches
    .map((m) => normalizeIdNumber(m))
    .filter((d) => [10, 13, 17].includes(d.length));
  const idNumber =
    candidateIds.find((d) => d.length === 17) ??
    candidateIds.find((d) => d.length === 13) ??
    candidateIds.find((d) => d.length === 10) ??
    '';

  // Extract DOB
  const dobMatch =
    normalizedText.match(
      /\b(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4}|\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{4})\b/i
    )?.[1] ?? '';
  const dob = dobMatch ? normalizeDob(dobMatch, padZero) : '';

  // Extract English Name
  let englishName = '';
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(/^Name\s*[:\-]?\s*(.+)$/i);
    if (m?.[1]) {
      englishName = cleanNameField(m[1]);
      break;
    }
    if (/^Name\s*[:\-]?$/i.test(lines[i]) && lines[i + 1]) {
      englishName = cleanNameField(lines[i + 1]);
      break;
    }
  }
  if (!englishName) {
    const upperLine = lines.find(
      (l) =>
        /^[A-Z][A-Z.\s]{4,40}$/.test(l) &&
        !/NATIONAL|REPUBLIC|BANGLADESH|GOVERNMENT|CARD|BIRTH|DATE|NID/.test(l)
    );
    if (upperLine) englishName = cleanNameField(upperLine);
  }

  // Extract Bangla Name, Father, Mother
  let banglaName = '';
  let fatherName = '';
  let motherName = '';

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!banglaName && /^(?:নাম|Name)\s*[:ঃ\-]/.test(line)) {
      const val = cleanNameField(line);
      if (val && !/^[A-Za-z.\s]+$/.test(val)) banglaName = val;
    } else if (!fatherName && /^(?:পিতার নাম|পিতা|Father(?:'s Name)?)\s*[:ঃ\-]?/i.test(line)) {
      const val = cleanNameField(line);
      if (val) fatherName = val;
    } else if (!motherName && /^(?:মাতার নাম|মাতা|Mother(?:'s Name)?)\s*[:ঃ\-]?/i.test(line)) {
      const val = cleanNameField(line);
      if (val) motherName = val;
    }
  }

  const documentType =
    idNumber.length === 17 && !/NID/i.test(rawText)
      ? 'BIRTH_CERT_DIGITAL'
      : idNumber.length === 10 || /NID|National ID/i.test(rawText)
        ? 'NID'
        : 'UNKNOWN';

  const result = normalizeExtractedData(
    {
      documentType,
      banglaName,
      englishName,
      isEnglishNameGenerated: false,
      fatherName,
      motherName,
      dob,
      idNumber,
    },
    padZero
  );

  result.warnings = [
    'অফলাইন OCR (Tesseract) ব্যবহার করা হয়েছে—সব তথ্য ভালোভাবে যাচাই ও প্রয়োজনমতো এডিট করে নিন।',
    ...result.warnings,
  ];

  return result;
}

export async function runOfflineTesseractOcr(
  imageBlob: Blob,
  padZero = true,
  onProgress?: (pct: number) => void
): Promise<OfflineOcrResult> {
  const t0 = performance.now();
  const { createWorker } = await import('tesseract.js');

  const worker = await createWorker('eng+ben', 1, {
    logger: (msg) => {
      if (msg.status === 'recognizing text' && typeof msg.progress === 'number') {
        onProgress?.(Math.round(msg.progress * 100));
      }
    },
  });

  try {
    const {
      data: { text },
    } = await worker.recognize(imageBlob);

    const parsed = parseOfflineOcrText(text, padZero);
    return {
      data: parsed,
      rawText: text,
      elapsedMs: Math.round(performance.now() - t0),
    };
  } finally {
    await worker.terminate();
  }
}
