export type DocumentType = 'NID' | 'BIRTH_CERT_DIGITAL' | 'BIRTH_CERT_OLD' | 'UNKNOWN';

export interface ExtractedPersonData {
  documentType: DocumentType;
  banglaName: string;
  englishName: string;
  isEnglishNameGenerated: boolean;
  fatherName: string;
  motherName: string;
  dob: string;
  idNumber: string;
  warnings: string[];
}

const BN_DIGITS: Record<string, string> = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9',
};

const MONTH_MAP: Record<string, string> = {
  jan: '01',
  january: '01',
  'জানু': '01',
  'জানুয়ারি': '01',
  'জানুয়ারি': '01',
  feb: '02',
  february: '02',
  'ফেব্রু': '02',
  'ফেব্রুয়ারি': '02',
  'ফেব্রুয়ারি': '02',
  mar: '03',
  march: '03',
  'মার্চ': '03',
  apr: '04',
  april: '04',
  'এপ্রিল': '04',
  may: '05',
  'মে': '05',
  jun: '06',
  june: '06',
  'জুন': '06',
  jul: '07',
  july: '07',
  'জুলাই': '07',
  aug: '08',
  august: '08',
  'আগস্ট': '08',
  'আগষ্ট': '08',
  sep: '09',
  sept: '09',
  september: '09',
  'সেপ্টেম্বর': '09',
  oct: '10',
  october: '10',
  'অক্টোবর': '10',
  nov: '11',
  november: '11',
  'নভেম্বর': '11',
  dec: '12',
  december: '12',
  'ডিসেম্বর': '12',
};

export function toEnglishDigits(input: string): string {
  return (input || '').replace(/[০-৯]/g, (d) => BN_DIGITS[d] ?? d);
}

export function cleanNameField(input: string): string {
  return (input || '')
    .trim()
    .replace(
      /^(?:পিতার নাম|মাতার নাম|Father's Name|Mother's Name|নাম|Name|পিতা|মাতা|Father|Mother)\s*(?:[:ঃ\-]+|\s)\s*/i,
      ''
    )
    .replace(/[।.,;:\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeIdNumber(raw: string): string {
  return toEnglishDigits(raw).replace(/[^0-9]/g, '');
}

export function normalizeDob(raw: string, padZero = true): string {
  const cleaned = toEnglishDigits(raw)
    .replace(/[,|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';

  const format = (d: string, m: string, y: string) =>
    padZero
      ? `${d.padStart(2, '0')}/${m.padStart(2, '0')}/${y}`
      : `${Number(d)}/${Number(m)}/${y}`;

  // Numeric: DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY, or spaced boxed digits "23 01 2015"
  const numMatch = cleaned.match(/^(\d{1,2})[\/\-\.\s]+(\d{1,2})[\/\-\.\s]+(\d{4})$/);
  if (numMatch) {
    return format(numMatch[1], numMatch[2], numMatch[3]);
  }

  // Text month: "10 Jun 1971", "13ই এপ্রিল 2001", "13 April 2001"
  const txtMatch = cleaned.match(
    /^(\d{1,2})(?:st|nd|rd|th|ই|শে|ঠা|রা|লা)?\s+([^\d\s]+)\s+(\d{4})$/i
  );
  if (txtMatch) {
    const mm = MONTH_MAP[txtMatch[2].toLowerCase()];
    if (mm) return format(txtMatch[1], mm, txtMatch[3]);
  }

  return cleaned;
}

export function normalizeExtractedData(
  raw: Partial<ExtractedPersonData>,
  padZero = true
): ExtractedPersonData {
  const warnings: string[] = [];
  const documentType: DocumentType = raw.documentType ?? 'UNKNOWN';
  const dob = normalizeDob(raw.dob ?? '', padZero);
  const idNumber = normalizeIdNumber(raw.idNumber ?? '');

  if (documentType === 'NID' && ![10, 13, 17].includes(idNumber.length)) {
    warnings.push(
      `NID নম্বরে ${idNumber.length}টি সংখ্যা পাওয়া গেছে (সাধারণত ১০, ১৩ বা ১৭ ডিজিট হয়)। অনুগ্রহ করে মিলিয়ে নিন।`
    );
  }

  if (
    (documentType === 'BIRTH_CERT_DIGITAL' || documentType === 'BIRTH_CERT_OLD') &&
    ![13, 17].includes(idNumber.length)
  ) {
    warnings.push(
      `জন্ম নিবন্ধন নম্বরে ${idNumber.length}টি সংখ্যা পাওয়া গেছে (সাধারণত ১৭ বা ১৩ ডিজিট হয়)। অনুগ্রহ করে মিলিয়ে নিন।`
    );
  }

  const dobParts = dob.split('/');
  const dobYear = dobParts.length === 3 ? dobParts[2] : '';
  if (
    (documentType === 'BIRTH_CERT_DIGITAL' || documentType === 'BIRTH_CERT_OLD') &&
    idNumber.length === 17 &&
    dobYear &&
    !idNumber.startsWith(dobYear)
  ) {
    warnings.push(
      `জন্ম সাল (${dobYear}) ও নিবন্ধন নম্বরের প্রথম ৪ সংখ্যা (${idNumber.slice(0, 4)}) মিলছে না—নম্বরটি যাচাই করুন।`
    );
  }

  if (!/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(dob)) {
    warnings.push('জন্ম তারিখ সঠিকভাবে ফরম্যাট করা যায়নি—ম্যানুয়ালি দেখে নিন।');
  }

  return {
    documentType,
    banglaName: cleanNameField(raw.banglaName ?? ''),
    englishName: cleanNameField(raw.englishName ?? '').toUpperCase(),
    isEnglishNameGenerated: Boolean(raw.isEnglishNameGenerated),
    fatherName: cleanNameField(raw.fatherName ?? ''),
    motherName: cleanNameField(raw.motherName ?? ''),
    dob,
    idNumber,
    warnings,
  };
}
