export interface BrcSegmentCheck {
  isSeventeenDigit: boolean;
  yearPart: string; // First 4 digits (Birth Year)
  geoCodePart: string; // Next 7 digits (Union/Geo Code, e.g., Begampur: 1812323)
  serialPart: string; // Last 6 digits (Unique serial)
  expectedYear: string; // 4-digit birth year extracted from DD/MM/YYYY dob, else ""
  yearOk: boolean | null; // true if matches expectedYear, false if mismatch, null if unknown
  yearMatchesDob: boolean | null; // Backwards-compatible alias of yearOk
  isBegampurCode: boolean; // geoCodePart === '1812323'
  needsCheck: boolean; // true iff !isSeventeenDigit || yearOk === false || (mentionsBegampur && !isBegampurCode) || warnings.length > 0
  warnings: string[];
}

export const BEGAMPUR_GEO_CODE = '1812323';

/**
 * Forces every English name to ALL UPPERCASE and strips field labels, extra whitespace, and trailing punctuation.
 */
export function formatEnglishUpper(input: string): string {
  return (input || '')
    .replace(/^(?:Name|Father's Name|Mother's Name|Father|Mother)\s*[:\-]?\s*/i, '')
    .replace(/\s+/g, ' ')
    .replace(/[.,;:\s]+$/g, '')
    .trim()
    .toUpperCase();
}

/**
 * Structural validation of 17-digit Bangladesh Birth Registration Numbers.
 * NEVER mutates or fabricates digits — only emits non-blocking warnings to spot green-line or blur errors quickly.
 */
export function validateBirthRegNumber(
  idNumber: string,
  dob: string,
  documentType: string,
  unionHintText = ''
): BrcSegmentCheck {
  const warnings: string[] = [];
  const digits = (idNumber || '').replace(/[^0-9]/g, '');
  const dobYear = /^\d{1,2}\/\d{1,2}\/(\d{4})$/.exec(dob)?.[1] || '';

  if (documentType !== 'BIRTH_CERT_DIGITAL' && documentType !== 'BIRTH_CERT_OLD') {
    return {
      isSeventeenDigit: false,
      yearPart: '',
      geoCodePart: '',
      serialPart: '',
      expectedYear: dobYear,
      yearOk: null,
      yearMatchesDob: null,
      isBegampurCode: false,
      needsCheck: false,
      warnings,
    };
  }

  const mentionsBegampur = /বেগমপুর|begampur|begunbari/i.test(unionHintText);

  if (digits.length !== 17 && digits.length !== 13) {
    warnings.push(
      `জন্ম নিবন্ধন নম্বরে ${digits.length}টি সংখ্যা পাওয়া গেছে (সাধারণত ১৭ বা ১৩ ডিজিট হয়)—দাগ বা ঝাপসা অংশ যাচাই করুন।`
    );
  }

  if (digits.length !== 17) {
    const yearPart = digits.slice(0, 4);
    const geoCodePart = digits.slice(4, 11);
    const serialPart = digits.slice(11);
    const yearOk = dobYear ? digits.startsWith(dobYear) : null;
    const isBegampurCode = geoCodePart === BEGAMPUR_GEO_CODE;
    const needsCheck = true;

    return {
      isSeventeenDigit: false,
      yearPart,
      geoCodePart,
      serialPart,
      expectedYear: dobYear,
      yearOk,
      yearMatchesDob: yearOk,
      isBegampurCode,
      needsCheck,
      warnings,
    };
  }

  const yearPart = digits.slice(0, 4);
  const geoCodePart = digits.slice(4, 11);
  const serialPart = digits.slice(11, 17);

  const yearOk = dobYear ? yearPart === dobYear : null;
  if (dobYear && yearPart !== dobYear) {
    warnings.push(
      `জন্ম সাল (${dobYear}) এবং নিবন্ধন নম্বরের প্রথম ৪ ডিজিট (${yearPart}) মিলছে না—গ্রিন লাইন বা অস্পষ্টতার কারণে ভুল হতে পারে, দয়া করে যাচাই করুন।`
    );
  }

  const isBegampurCode = geoCodePart === BEGAMPUR_GEO_CODE;
  if (mentionsBegampur && !isBegampurCode) {
    warnings.push(
      `বেগমপুর ইউনিয়নের কোড সাধারণত ${BEGAMPUR_GEO_CODE} হয়, কিন্তু এখানে ${geoCodePart} পড়া হয়েছে—কার্ড দেখে নিশ্চিত হয়ে নিন।`
    );
  }

  const needsCheck =
    yearOk === false || (mentionsBegampur && !isBegampurCode) || warnings.length > 0;

  return {
    isSeventeenDigit: true,
    yearPart,
    geoCodePart,
    serialPart,
    expectedYear: dobYear,
    yearOk,
    yearMatchesDob: yearOk,
    isBegampurCode,
    needsCheck,
    warnings,
  };
}
