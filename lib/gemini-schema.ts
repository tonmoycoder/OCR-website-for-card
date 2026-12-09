export const BD_DOC_SYSTEM_INSTRUCTION = `Extract Bangladeshi NID or Birth Certificate data accurately as JSON:
- documentType: "NID", "BIRTH_CERT_DIGITAL", "BIRTH_CERT_OLD", or "UNKNOWN".
- banglaName: Subject's Bangla name (preserve মোঃ/মোছাঃ/মহাঃ/মুসাবত/শ্রী; strip labels like নাম:/নামঃ and trailing দাঁড়ি ।).
- englishName: Exact printed English name in ALL UPPERCASE (isEnglishNameGenerated=false). If Bangla-only old cert, transliterate to standard BD English spelling in ALL UPPERCASE e.g. মোঃ->MD, মোছাঃ->MST (isEnglishNameGenerated=true).
- fatherName, motherName: Subject's parents (prefer Bangla if printed; strip labels পিতা:/মাতা:/Father:/Mother: and trailing punctuation).
- dob: Subject's Date of Birth (NOT registration/issue date) in English digits strictly DD/MM/YYYY. If 2-digit handwritten year, check Bangla words below.
- idNumber: ONLY subject's NID or Birth Reg No (ignore parent IDs at bottom). English digits 0-9 only, NO spaces or box dividers. For 17-box old certs, read every box left-to-right (4-digit birth year + 7-digit area + 6-digit serial).
Return "" if unreadable.`;

export const BD_DOC_JSON_SCHEMA = {
  type: 'object',
  properties: {
    documentType: {
      type: 'string',
      enum: ['NID', 'BIRTH_CERT_DIGITAL', 'BIRTH_CERT_OLD', 'UNKNOWN'],
    },
    banglaName: { type: 'string' },
    englishName: { type: 'string' },
    isEnglishNameGenerated: { type: 'boolean' },
    fatherName: { type: 'string' },
    motherName: { type: 'string' },
    dob: { type: 'string' },
    idNumber: { type: 'string' },
  },
  required: [
    'documentType',
    'banglaName',
    'englishName',
    'isEnglishNameGenerated',
    'fatherName',
    'motherName',
    'dob',
    'idNumber',
  ],
  additionalProperties: false,
} as const;
