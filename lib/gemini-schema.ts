import { Type } from '@google/genai';

export function buildVisionSchema(includeParentEnglish: boolean) {
  const baseProperties: Record<string, unknown> = {
    documentType: {
      type: Type.STRING,
      enum: ['NID', 'BIRTH_CERT_DIGITAL', 'BIRTH_CERT_OLD', 'UNKNOWN'],
    },
    unionName: { type: Type.STRING },
    banglaName: { type: Type.STRING },
    englishName: { type: Type.STRING },
    isEnglishNameGenerated: { type: Type.BOOLEAN },
    fatherNameBangla: { type: Type.STRING },
    motherNameBangla: { type: Type.STRING },
    dob: { type: Type.STRING },
    boxedDigitsSpaced: {
      type: Type.STRING,
      description:
        'For boxed/grid BRC or spaced NID numbers, transcribe every visible box/digit left-to-right separated by single spaces (use ? for any completely illegible digit); empty string if not applicable.',
    },
    idNumber: {
      type: Type.STRING,
      description: 'Continuous English digits 0-9 only, no spaces or separators.',
    },
  };

  const baseRequired = [
    'documentType',
    'unionName',
    'banglaName',
    'englishName',
    'isEnglishNameGenerated',
    'fatherNameBangla',
    'motherNameBangla',
    'dob',
    'boxedDigitsSpaced',
    'idNumber',
  ];

  if (!includeParentEnglish) {
    return {
      type: Type.OBJECT,
      properties: baseProperties,
      required: baseRequired,
    };
  }

  return {
    type: Type.OBJECT,
    properties: {
      ...baseProperties,
      fatherNameEnglish: { type: Type.STRING },
      isFatherEnglishGenerated: { type: Type.BOOLEAN },
      motherNameEnglish: { type: Type.STRING },
      isMotherEnglishGenerated: { type: Type.BOOLEAN },
    },
    required: [
      ...baseRequired,
      'fatherNameEnglish',
      'isFatherEnglishGenerated',
      'motherNameEnglish',
      'isMotherEnglishGenerated',
    ],
  };
}

export function buildGroundedPrompt(includeParentEnglish: boolean): string {
  const parentEnglishRule = includeParentEnglish
    ? `fatherNameEnglish & motherNameEnglish: REQUIRED in ALL CAPS. If printed in English on the document, copy verbatim in ALL CAPS (isFatherEnglishGenerated=false / isMotherEnglishGenerated=false). If printed ONLY in Bangla (e.g., NID or Old BRC), transliterate from the extracted Bangla name into standard Bangladeshi English in ALL CAPS (applying prefix mappings মোঃ->MD, মোছাঃ->MST, মহাঃ->MAHA) and set the corresponding is...Generated=true.`
    : `Do NOT generate English names for Father or Mother; extract ONLY their exact Bangla names in fatherNameBangla and motherNameBangla.`;

  return `Zero-hallucination precision OCR for Bangladesh NID and Birth Registration Certificates (Digital & Old Boxed BRC).
CRITICAL GROUNDING RULES:
1. VERBATIM BANGLA (ZERO AUTOCORRECT): Transcribe the exact printed Bengali glyphs character-by-character without guessing or modernizing spellings. Carefully distinguish similar glyphs (ছ/স, ব/র, ন/ল, ম/স, য/য়) and digits (3/8, 5/6, 1/7, ০/৩/৬/৯). Join OCR-split single-akshar spacing within a word while preserving separate words and honorific prefixes (মোঃ, মোছাঃ, মহাঃ). Strip field labels (নাম:, পিতা:, মাতা:, পিতার নাম:, মাতার নাম:, Name:, Father:, Mother:, Father's Name:, Mother's Name:) and trailing "।".
2. PARENT ORDER TRAP: On NID & Old BRC, Father ("পিতা") is above Mother ("মাতা"). On Digital Bilingual BRC, Mother ("মাতা") is printed ABOVE Father ("পিতা") — ALWAYS match by explicit field label, NEVER by vertical position.
3. GREEN-LINE & GLARE ARTIFACT RULE: Ignore bright vertical green/white phone LCD screen lines, camera reflections, or glare cutting across the image. NEVER invent, guess, or fabricate obscured digits; emit "?" in boxedDigitsSpaced for any box/digit that is completely unreadable.
4. BOXED BRC & ID NUMBER GROUNDING: For boxed/grid BRC or spaced NID numbers, transcribe every visible box/digit strictly left-to-right separated by single spaces in boxedDigitsSpaced (converting Bangla digits ০-৯ to English 0-9, using "?" only when completely illegible; "" if not boxed/spaced). In idNumber, emit continuous English digits 0-9 only (NID: 10/13/17 digits; BRC: 17/13 digits) with no spaces or separators.
5. SUBJECT ENGLISH NAME: Return englishName in ALL CAPS. If printed on the card, copy verbatim in ALL CAPS (isEnglishNameGenerated=false). If absent (e.g., Bangla-only Old BRC), transliterate from banglaName into standard Bangladeshi English in ALL CAPS (মোঃ->MD, মোছাঃ->MST, মহাঃ->MAHA) and set isEnglishNameGenerated=true.
6. PARENT ENGLISH NAMES: ${parentEnglishRule}
7. DATES & UNION: Extract dob strictly as English DD/MM/YYYY (the subject's birth date, NEVER the issue/registration date). Extract unionName from the issuing Union Parishad / Municipality header if visible, otherwise "".`;
}

export const buildVisionPrompt = buildGroundedPrompt;
