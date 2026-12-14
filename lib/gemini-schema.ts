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
        'For boxed/grid BRC or spaced NID numbers, transcribe every visible box/digit left-to-right separated by single spaces (use ? for any completely illegible digit); empty string if not applicable.',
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
    ? `fatherNameEnglish & motherNameEnglish: REQUIRED in ALL CAPS. If printed in English on the document, copy verbatim in ALL CAPS (isFatherEnglishGenerated=false / isMotherEnglishGenerated=false). If printed ONLY in Bangla (e.g., NID or Old BRC), transliterate from the extracted Bangla name into standard Bangladeshi English in ALL CAPS (applying prefix mappings মোঃ->MD, মোছাঃ->MST, মহাঃ->MAHA) and set the corresponding is...EnglishGenerated=true.`
    : `Do NOT generate English names for Father or Mother; extract ONLY their exact Bangla names in fatherNameBangla and motherNameBangla.`;

  return `Zero-hallucination precision OCR for Bangladesh NID and Birth Registration Certificates (Digital, English-only, & Old Boxed BRC).
CRITICAL GROUNDING RULES:
1. GROUNDING FIRST: Always populate detectedScript ("BANGLA_ONLY" | "ENGLISH_ONLY" | "BILINGUAL"), rawIdDigitsOriginalScript, rawDobOriginalScript, dobInWords (the spelled-out birth date if printed, else ""), and boxedDigitsSpaced BEFORE emitting final normalized fields.
2. VERBATIM BANGLA & CONJUNCTS (ZERO AUTOCORRECT): Transcribe the exact printed Bengali glyphs character-by-character without guessing, normalizing, or replacing uncommon surnames or words with common ones. Carefully distinguish ছ vs স/শ/ষ, and ব/র/ন/ল/ম, and য/য়. Preserve every Bengali conjunct (যুক্তাক্ষর) intact. Join OCR-split single-akshar spacing within a word while preserving word boundaries and honorific prefixes (মোঃ, মোছাঃ, মহাঃ). Strip field labels (নাম:, পিতা:, মাতা:, পিতার নাম:, মাতার নাম:, Name:, Father:, Mother:, Father's Name:, Mother's Name:) and trailing "।".
3. BENGALI 4 vs 8 & DIGIT ACCURACY: Explicitly verify Bengali numerals: ৪ is Bengali 4 and ৮ is Bengali 8 (never confuse ৪ with ৮, nor ০/৩/৬/৯ or English 3/8, 5/6, 1/7). Cross-check rawDobOriginalScript and dobInWords against dob and the first 4 digits of 17-digit BRC numbers.
4. PARENT ORDER TRAP: On NID & Old BRC, Father ("পিতা" / "Father") is above Mother ("মাতা" / "Mother"). On Digital Bilingual BRC, Mother ("মাতা") is printed ABOVE Father ("পিতা") — ALWAYS match by explicit field label, NEVER by vertical position.
5. GREEN-LINE & GLARE ARTIFACT RULE: Ignore bright vertical green/white phone LCD screen lines, camera reflections, or glare cutting across the image. NEVER invent, guess, or fabricate obscured digits; emit "?" in boxedDigitsSpaced for any box/digit that is completely unreadable.
6. BOXED BRC & ID NUMBER GROUNDING: For boxed/grid BRC or spaced NID numbers, transcribe every visible box/digit strictly left-to-right separated by single spaces in boxedDigitsSpaced (converting Bangla digits ০-৯ to English 0-9, using "?" only when completely illegible; "" if not boxed/spaced). In idNumber, emit continuous English digits 0-9 only (NID: 10/13/17 digits; BRC: 17/13 digits) with no spaces or separators.
7. BIDIRECTIONAL SCRIPT RULES:
   - BANGLA_ONLY: Copy Bangla fields verbatim (isBanglaNameGenerated=false, isFatherBanglaGenerated=false, isMotherBanglaGenerated=false). Transliterate subject englishName in ALL CAPS (মোঃ->MD, মোছাঃ->MST, মহাঃ->MAHA) with isEnglishNameGenerated=true.
   - ENGLISH_ONLY: Copy printed English names verbatim in ALL CAPS (isEnglishNameGenerated=false, and if includeParentEnglish, isFatherEnglishGenerated=false / isMotherEnglishGenerated=false). Generate natural Bangladeshi Bengali script for banglaName, fatherNameBangla, and motherNameBangla with isBanglaNameGenerated=true, isFatherBanglaGenerated=true, and isMotherBanglaGenerated=true.
   - BILINGUAL: Copy both scripts verbatim without generating (is...Generated=false for printed fields; if a parent English field is missing on a mixed card like Smart NID and parent English is requested, transliterate in ALL CAPS with is...EnglishGenerated=true).
8. PARENT ENGLISH NAMES: ${parentEnglishRule}
9. DATES & UNION: Extract dob strictly as English DD/MM/YYYY (the subject's birth date, NEVER the issue/registration date). Extract unionName from the issuing Union Parishad / Municipality header if visible, otherwise "".`;
}

export const buildVisionPrompt = buildGroundedPrompt;
