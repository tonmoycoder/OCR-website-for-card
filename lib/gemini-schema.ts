import { Type } from '@google/genai';
import { z } from 'zod';

export type DetectedScript = 'BANGLA_ONLY' | 'ENGLISH_ONLY' | 'BILINGUAL';

export const RawExtractionSchema = z.object({
  detectedScript: z
    .enum(['BANGLA_ONLY', 'ENGLISH_ONLY', 'BILINGUAL'])
    .optional(),
  rawIdDigitsOriginalScript: z.string().optional().default(''),
  rawDobOriginalScript: z.string().optional().default(''),
  dobInWords: z.string().optional().default(''),
  boxedDigitsSpaced: z.string().optional().default(''),
  documentType: z
    .enum(['NID', 'BIRTH_CERT_DIGITAL', 'BIRTH_CERT_OLD', 'UNKNOWN'])
    .default('UNKNOWN'),
  unionName: z.string().optional().default(''),
  banglaName: z.string().default(''),
  englishName: z.string().default(''),
  isEnglishNameGenerated: z.boolean().default(false),
  isBanglaNameGenerated: z.boolean().optional().default(false),
  fatherNameBangla: z.string().default(''),
  isFatherBanglaGenerated: z.boolean().optional().default(false),
  fatherNameEnglish: z.string().optional().default(''),
  isFatherEnglishGenerated: z.boolean().optional().default(false),
  motherNameBangla: z.string().default(''),
  isMotherBanglaGenerated: z.boolean().optional().default(false),
  motherNameEnglish: z.string().optional().default(''),
  isMotherEnglishGenerated: z.boolean().optional().default(false),
  dob: z.string().default(''),
  idNumber: z.string().default(''),
});

export type RawExtractionResult = z.infer<typeof RawExtractionSchema>;

function coerceString(val: unknown): string {
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'bigint') return String(val);
  return '';
}

function coerceBoolean(val: unknown): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') return val.trim().toLowerCase() === 'true';
  return false;
}

function coerceDetectedScript(val: unknown): DetectedScript | undefined {
  if (val === 'BANGLA_ONLY' || val === 'ENGLISH_ONLY' || val === 'BILINGUAL') {
    return val;
  }
  if (typeof val !== 'string' || !val.trim()) return undefined;
  const lower = val.toLowerCase();
  if (lower.includes('bilingual') || ((lower.includes('bangla') || lower.includes('bengali')) && lower.includes('english'))) {
    return 'BILINGUAL';
  }
  if (lower.includes('bangla') || lower.includes('bengali') || lower === 'bn') {
    return 'BANGLA_ONLY';
  }
  if (lower.includes('english') || lower === 'en') {
    return 'ENGLISH_ONLY';
  }
  return undefined;
}

function coerceDocumentType(
  val: unknown
): 'NID' | 'BIRTH_CERT_DIGITAL' | 'BIRTH_CERT_OLD' | 'UNKNOWN' {
  if (
    val === 'NID' ||
    val === 'BIRTH_CERT_DIGITAL' ||
    val === 'BIRTH_CERT_OLD' ||
    val === 'UNKNOWN'
  ) {
    return val;
  }
  if (typeof val !== 'string' || !val.trim()) return 'UNKNOWN';
  const lower = val.toLowerCase();
  if (lower.includes('nid') || lower.includes('national id') || lower.includes('জাতীয় পরিচয়')) {
    return 'NID';
  }
  if (lower.includes('digital')) {
    return 'BIRTH_CERT_DIGITAL';
  }
  if (lower.includes('birth') || lower.includes('brc') || lower.includes('জন্ম')) {
    return 'BIRTH_CERT_OLD';
  }
  return 'UNKNOWN';
}

function normalizeParsedJsonObject(obj: Record<string, unknown>): RawExtractionResult {
  const detectedScript = coerceDetectedScript(obj.detectedScript);
  return RawExtractionSchema.parse({
    ...(detectedScript ? { detectedScript } : {}),
    rawIdDigitsOriginalScript: coerceString(obj.rawIdDigitsOriginalScript),
    rawDobOriginalScript: coerceString(obj.rawDobOriginalScript),
    dobInWords: coerceString(obj.dobInWords),
    boxedDigitsSpaced: coerceString(obj.boxedDigitsSpaced),
    documentType: coerceDocumentType(obj.documentType),
    unionName: coerceString(obj.unionName),
    banglaName: coerceString(obj.banglaName),
    englishName: coerceString(obj.englishName),
    isEnglishNameGenerated: coerceBoolean(obj.isEnglishNameGenerated),
    isBanglaNameGenerated: coerceBoolean(obj.isBanglaNameGenerated),
    fatherNameBangla: coerceString(obj.fatherNameBangla || obj.fatherName),
    isFatherBanglaGenerated: coerceBoolean(obj.isFatherBanglaGenerated),
    fatherNameEnglish: coerceString(obj.fatherNameEnglish),
    isFatherEnglishGenerated: coerceBoolean(obj.isFatherEnglishGenerated),
    motherNameBangla: coerceString(obj.motherNameBangla || obj.motherName),
    isMotherBanglaGenerated: coerceBoolean(obj.isMotherBanglaGenerated),
    motherNameEnglish: coerceString(obj.motherNameEnglish),
    isMotherEnglishGenerated: coerceBoolean(obj.isMotherEnglishGenerated),
    dob: coerceString(obj.dob),
    idNumber: coerceString(obj.idNumber),
  });
}

/**
 * Attempts to parse and recover RawExtractionResult from model JSON text
 * (handling markdown fences, null values, and truncated outputs). Returns null if unparseable.
 */
export function tryParseRawExtractionJson(rawText: string): RawExtractionResult | null {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return normalizeParsedJsonObject(parsed as Record<string, unknown>);
    }
  } catch {
    const start = cleaned.indexOf('{');
    if (start >= 0) {
      let candidate = cleaned.slice(start);
      const end = candidate.lastIndexOf('}');
      if (end > 0) {
        candidate = candidate.slice(0, end + 1);
      } else {
        const quoteCount = (candidate.match(/(?<!\\)"/g) || []).length;
        if (quoteCount % 2 === 1) candidate += '"';
        candidate = candidate.replace(/,\s*$/, '') + '}';
      }
      try {
        const parsed = JSON.parse(candidate);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return normalizeParsedJsonObject(parsed as Record<string, unknown>);
        }
      } catch {
        const pick = (key: string) => {
          const m = cleaned.match(new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`));
          if (!m) return '';
          try {
            return JSON.parse(`"${m[1]}"`) as string;
          } catch {
            return m[1].replace(/\\"/g, '"');
          }
        };
        const detectedScript = coerceDetectedScript(pick('detectedScript'));
        const documentType = coerceDocumentType(pick('documentType'));

        const recovered: Record<string, unknown> = {
          ...(detectedScript ? { detectedScript } : {}),
          rawIdDigitsOriginalScript: pick('rawIdDigitsOriginalScript'),
          rawDobOriginalScript: pick('rawDobOriginalScript'),
          dobInWords: pick('dobInWords'),
          boxedDigitsSpaced: pick('boxedDigitsSpaced'),
          documentType,
          unionName: pick('unionName'),
          banglaName: pick('banglaName'),
          englishName: pick('englishName'),
          isEnglishNameGenerated: /"isEnglishNameGenerated"\s*:\s*true/.test(cleaned),
          isBanglaNameGenerated: /"isBanglaNameGenerated"\s*:\s*true/.test(cleaned),
          fatherNameBangla: pick('fatherNameBangla') || pick('fatherName'),
          isFatherBanglaGenerated: /"isFatherBanglaGenerated"\s*:\s*true/.test(cleaned),
          fatherNameEnglish: pick('fatherNameEnglish'),
          isFatherEnglishGenerated: /"isFatherEnglishGenerated"\s*:\s*true/.test(cleaned),
          motherNameBangla: pick('motherNameBangla') || pick('motherName'),
          isMotherBanglaGenerated: /"isMotherBanglaGenerated"\s*:\s*true/.test(cleaned),
          motherNameEnglish: pick('motherNameEnglish'),
          isMotherEnglishGenerated: /"isMotherEnglishGenerated"\s*:\s*true/.test(cleaned),
          dob: pick('dob'),
          idNumber: pick('idNumber'),
        };
        if (
          recovered.banglaName ||
          recovered.englishName ||
          recovered.idNumber ||
          recovered.boxedDigitsSpaced ||
          recovered.rawIdDigitsOriginalScript ||
          recovered.dob ||
          recovered.rawDobOriginalScript ||
          recovered.dobInWords
        ) {
          return RawExtractionSchema.parse(recovered);
        }
      }
    }
  }
  return null;
}

export function buildVisionSchema(includeParentEnglish: boolean): {
  type: Type;
  properties: Record<string, unknown>;
  required: string[];
  propertyOrdering: string[];
} {
  const baseProperties: Record<string, unknown> = {
    detectedScript: {
      type: Type.STRING,
      enum: ['BANGLA_ONLY', 'ENGLISH_ONLY', 'BILINGUAL'],
      description:
        'Primary printed script(s) observed on the card: BANGLA_ONLY, ENGLISH_ONLY, or BILINGUAL.',
    },
    rawIdDigitsOriginalScript: {
      type: Type.STRING,
      description:
        'Exact ID / Birth Registration digits copied verbatim in their printed script (Bangla ০-৯ or English 0-9) before conversion; empty string if unreadable.',
    },
    rawDobOriginalScript: {
      type: Type.STRING,
      description:
        'Exact Date of Birth string copied verbatim as printed on the card (including Bangla digits/month names if printed in Bangla); empty string if missing.',
    },
    dobInWords: {
      type: Type.STRING,
      description:
        'Exact Date of Birth in words ("কথায়" / "In Words") printed on Birth Certificates if present; empty string if absent.',
    },
    boxedDigitsSpaced: {
      type: Type.STRING,
      description:
        'For boxed/grid BRC or spaced NID numbers, transcribe every visible cell left-to-right separated by spaces in its EXACT printed script (Bangla ০-৯ stays Bangla ০-৯; English 0-9 stays English 0-9; use ? only for completely obliterated cells); "" if not boxed/spaced.',
    },
    documentType: {
      type: Type.STRING,
      enum: ['NID', 'BIRTH_CERT_DIGITAL', 'BIRTH_CERT_OLD', 'UNKNOWN'],
    },
    unionName: { type: Type.STRING },
    banglaName: { type: Type.STRING },
    englishName: { type: Type.STRING },
    isEnglishNameGenerated: { type: Type.BOOLEAN },
    isBanglaNameGenerated: { type: Type.BOOLEAN },
    fatherNameBangla: { type: Type.STRING },
    isFatherBanglaGenerated: { type: Type.BOOLEAN },
    motherNameBangla: { type: Type.STRING },
    isMotherBanglaGenerated: { type: Type.BOOLEAN },
    dob: { type: Type.STRING },
    idNumber: {
      type: Type.STRING,
      description: 'Continuous English digits 0-9 only, no spaces or separators.',
    },
  };

  const baseOrdering = [
    'detectedScript',
    'rawIdDigitsOriginalScript',
    'rawDobOriginalScript',
    'dobInWords',
    'boxedDigitsSpaced',
    'documentType',
    'unionName',
    'banglaName',
    'englishName',
    'isEnglishNameGenerated',
    'isBanglaNameGenerated',
    'fatherNameBangla',
    'isFatherBanglaGenerated',
    'motherNameBangla',
    'isMotherBanglaGenerated',
    'dob',
    'idNumber',
  ];

  if (!includeParentEnglish) {
    return {
      type: Type.OBJECT,
      properties: baseProperties,
      required: baseOrdering,
      propertyOrdering: baseOrdering,
    };
  }

  const fullOrdering = [
    ...baseOrdering,
    'fatherNameEnglish',
    'isFatherEnglishGenerated',
    'motherNameEnglish',
    'isMotherEnglishGenerated',
  ];

  return {
    type: Type.OBJECT,
    properties: {
      ...baseProperties,
      fatherNameEnglish: { type: Type.STRING },
      isFatherEnglishGenerated: { type: Type.BOOLEAN },
      motherNameEnglish: { type: Type.STRING },
      isMotherEnglishGenerated: { type: Type.BOOLEAN },
    },
    required: fullOrdering,
    propertyOrdering: fullOrdering,
  };
}

export function buildGroundedPrompt(includeParentEnglish: boolean): string {
  const parentEnglishRule = includeParentEnglish
    ? `fatherNameEnglish & motherNameEnglish: REQUIRED in ALL CAPS. Copy printed English verbatim (is...EnglishGenerated=false). If Bangla-only, transliterate from Bangla into ALL CAPS (মোঃ->MD, মোছাঃ->MST, মহাঃ->MAHA) with is...EnglishGenerated=true.`
    : `Do NOT generate fatherNameEnglish or motherNameEnglish; extract ONLY their exact Bangla names.`;

  return `Precision grounded OCR for Bangladesh NID and Birth Registration Certificates.
RULES:
1. GROUNDING FIRST: Fill detectedScript ("BANGLA_ONLY"|"ENGLISH_ONLY"|"BILINGUAL"), rawIdDigitsOriginalScript, rawDobOriginalScript, dobInWords ("" if absent), and boxedDigitsSpaced before normalized fields.
2. VERBATIM BANGLA: Report ONLY visibly printed strokes—never autocorrect or substitute uncommon words/surnames. Distinguish ছ vs স/শ/ষ, ব/র/ন/ল/ম, য/য়, and keep conjuncts (যুক্তবর্ণ) intact. Join split single-letter spacing within a word; preserve prefixes (মোঃ, মোছাঃ, মহাঃ); strip labels (নাম:, পিতা:, মাতা:, Name:, Father:, Mother:) and trailing "।".
3. ORIGINAL-SCRIPT DIGITS (৪ vs ৮): Keep Bengali digits ০-৯ verbatim in rawIdDigitsOriginalScript, rawDobOriginalScript, and boxedDigitsSpaced (never mentally translate ৪ to 8; ৪ is Bengali 4 and ৮ is Bengali 8). Preserve exact digit script per cell; use ? only for completely obliterated digits. Also copy dobInWords verbatim if printed.
4. LABEL-ONLY PARENTS: Match পিতা/Father strictly to Father and মাতা/Mother strictly to Mother (Digital BRC: Mother ("মাতা") is printed ABOVE Father ("পিতা")).
5. GREEN-LINE / GLARE: Ignore vertical phone LCD lines, glare, or reflections; never invent obscured digits.
6. BIDIRECTIONAL SCRIPT: BANGLA_ONLY -> verbatim Bangla + ALL CAPS English subject (মোঃ->MD, মোছাঃ->MST, মহাঃ->MAHA, isEnglishNameGenerated=true). ENGLISH_ONLY -> verbatim ALL CAPS English + natural Bangla (isBanglaNameGenerated=true, isFatherBanglaGenerated=true, isMotherBanglaGenerated=true). BILINGUAL -> copy printed scripts verbatim (transliterate missing parent English in ALL CAPS only if requested).
7. ${parentEnglishRule}
8. DATES & ID: dob in English DD/MM/YYYY (birth date only); idNumber in continuous English digits 0-9 (NID 10/13/17; BRC 17/13); unionName from header if visible else "".`;
}

export const buildVisionPrompt = buildGroundedPrompt;
