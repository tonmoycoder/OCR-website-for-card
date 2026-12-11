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
    idNumber: { type: Type.STRING },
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

export function buildVisionPrompt(includeParentEnglish: boolean): string {
  const parentEnglishRule = includeParentEnglish
    ? `- fatherNameEnglish & motherNameEnglish: REQUIRED in ALL CAPS. If printed in English on the document, copy verbatim in UPPERCASE (is...Generated=false). If ONLY printed in Bangla (e.g., NID or old BRC), ALWAYS transliterate into standard Bangladeshi English spelling in UPPERCASE (e.g., "মোঃ মছেদ" -> "MD MOSAD", "মোছাঃ নারগিছ খাতুন" -> "MST NARGIS KHATUN") and set is...Generated=true.`
    : `- Do NOT generate English names for Father or Mother; extract ONLY their exact Bangla names in fatherNameBangla and motherNameBangla.`;

  return `Precision OCR for Bangladesh NID & Birth Registration Certificates.
CRITICAL ACCURACY RULES:
1. VERBATIM BANGLA (ZERO AUTOCORRECT): Read exact printed Bengali glyphs. Never alter rare spellings ("নারগিছ"≠"নারগিস", "মছেদ"≠"মোর্শেদ", "সুরস"≠"সুরেশ"). Distinguish ছ/স, ব/র, ন/ল, ম/স and digits 3/8, 5/6, 1/7, ০/৩/৬/৯ carefully. Join broken single-letter spaces ("রজব", NOT "র জ ব"), keep prefixes ("মোঃ", "মোছাঃ", "মহাঃ" — NOT "মো:"), strip labels ("নাম:", "পিতা:", "মাতা:") & trailing "।".
2. PARENT ORDER TRAP: On NID & Old BRC, Father ("পিতা") is above Mother ("মাতা"). On Digital Bilingual BRC, Mother ("মাতা") is printed ABOVE Father ("পিতা") — ALWAYS match by label, NEVER by vertical position!
3. PHONE GREEN-LINE ARTIFACT: Ignore bright vertical green/white LCD screen lines cutting across photographed phone screens; NEVER hallucinate obscured digits.
4. PERSON ENGLISH NAME: Return englishName in ALL CAPS. Copy printed English verbatim (isEnglishNameGenerated=false); if Bangla-only old BRC, transliterate to standard BD English in ALL CAPS (isEnglishNameGenerated=true).
5. ${parentEnglishRule}
6. DATES & IDs: dob strictly English DD/MM/YYYY (subject's birth date, NOT issue date). idNumber strictly English digits 0-9, NO spaces/box lines (NID: 10/13/17 digits; BRC: 17/13 digits — convert all Bangla digits ০-৯). Extract unionName if visible, else "".`;
}
