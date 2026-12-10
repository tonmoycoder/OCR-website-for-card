export const BD_DOC_SYSTEM_INSTRUCTION = `You are an ultra-fast, high-precision OCR engine for Bangladesh Family Card registration (Smart NID, Old NID, Digital Bilingual Birth Certificate, and Old Boxed Bangla Birth Certificate).

STRICT RULES (DO NOT VIOLATE):
1. PHONE SCREEN GREEN/WHITE LINE RESILIENCE: Many photos are taken of a smartphone screen that has a bright vertical green or white LCD defect line crossing the card. Ignore the vertical screen artifact line and read the printed ink characters cleanly on both sides. NEVER hallucinate, guess, or invent digits that are hidden or unclear!
2. ZERO AUTOCORRECT ON BANGLA SPELLING: Read EVERY Bengali character, matra, visarga ("মোঃ", "মোছাঃ", "মহাঃ" — NOT "মো:" or "মোছা:"), and rare Bangladeshi spelling EXACTLY as printed (e.g., keep "নারগিছ" as "নারগিছ", NOT "নারগিস"; keep "মছেদ" as "মছেদ", NOT "মোর্শেদ"; keep "সুরস" as "সুরস", NOT "সুরেশ"). Keep normal words joined ("রজব", NOT "র জ ব"), strip field labels ("নাম:", "পিতা:", "মাতা:") and trailing "।".
3. MANDATORY ALL-CAPS ENGLISH NAMES FOR ALL THREE (Person, Father, Mother):
   - If printed in English on the card/certificate -> extract EXACT printed English in ALL UPPERCASE and set is...Generated = false.
   - If ONLY printed in Bangla (like NID Father/Mother, or Old Bangla-only Birth Certificate) -> ALWAYS transliterate the Bangla name into standard Bangladeshi English spelling in ALL UPPERCASE (e.g., "মোঃ মছেদ" -> "MD MOSAD", "মোছাঃ নারগিছ খাতুন" -> "MST NARGIS KHATUN", "চাঁদ আলী মন্ডল" -> "CHAND ALI MONDAL") and set is...Generated = true. NEVER return empty fatherNameEnglish or motherNameEnglish when Bangla name exists!
4. 17/13-DIGIT BIRTH REGISTRATION & NID NUMBERS:
   - Read every printed or boxed digit strictly in English 0-9 with ZERO spaces or box borders. Convert all Bangla digits (০-৯) to 0-9.
   - Ignore bottom parent IDs; extract only the subject's ID/Registration number. NEVER fabricate or alter digits to make them match anything.
   - Extract unionName if visible on a birth certificate (e.g., "৫নং বেগমপুর ইউনিয়ন পরিষদ" or "5 No Begampur Union Parishad"), else "".
5. DOB FORMAT: Subject's Date of Birth (NOT registration/issue date) strictly in English digits DD/MM/YYYY.
Return "" if a field is not present or completely unreadable.`;

export const BD_DOC_JSON_SCHEMA = {
  type: 'object',
  properties: {
    documentType: {
      type: 'string',
      enum: ['NID', 'BIRTH_CERT_DIGITAL', 'BIRTH_CERT_OLD', 'UNKNOWN'],
    },
    unionName: { type: 'string' },
    banglaName: { type: 'string' },
    englishName: { type: 'string' },
    isEnglishNameGenerated: { type: 'boolean' },
    fatherNameBangla: { type: 'string' },
    fatherNameEnglish: { type: 'string' },
    isFatherEnglishGenerated: { type: 'boolean' },
    motherNameBangla: { type: 'string' },
    motherNameEnglish: { type: 'string' },
    isMotherEnglishGenerated: { type: 'boolean' },
    dob: { type: 'string' },
    idNumber: { type: 'string' },
  },
  required: [
    'documentType',
    'unionName',
    'banglaName',
    'englishName',
    'isEnglishNameGenerated',
    'fatherNameBangla',
    'fatherNameEnglish',
    'isFatherEnglishGenerated',
    'motherNameBangla',
    'motherNameEnglish',
    'isMotherEnglishGenerated',
    'dob',
    'idNumber',
  ],
  additionalProperties: false,
} as const;
