import {
  formatEnglishUpper,
  validateBirthRegNumber,
  type BrcSegmentCheck,
} from './bd-brc-validator';
import {
  repairBrokenBanglaSpacing,
  transliterateBanglaNameToEnglish,
} from './transliterate';

export type DocumentType = 'NID' | 'BIRTH_CERT_DIGITAL' | 'BIRTH_CERT_OLD' | 'UNKNOWN';

export interface ExtractedPersonData {
  documentType: DocumentType;
  unionName?: string;
  banglaName: string;
  englishName: string;
  isEnglishNameGenerated: boolean;
  fatherNameBangla: string;
  fatherNameEnglish: string;
  isFatherEnglishGenerated: boolean;
  motherNameBangla: string;
  motherNameEnglish: string;
  isMotherEnglishGenerated: boolean;
  dob: string;
  idNumber: string;
  brcSegments?: BrcSegmentCheck;
  warnings: string[];
}

export interface LegacyCompatiblePersonData extends Partial<ExtractedPersonData> {
  fatherName?: string;
  motherName?: string;
}

export interface NormalizeOptions {
  padZero?: boolean;
  includeParentEnglish?: boolean;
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

const PLACEHOLDER_RE = /^(?:null|undefined|n\/a|na|none|-+)$/i;

export function cleanNameField(input: string): string {
  const cleaned = (input || '')
    .trim()
    .replace(
      /^(?:পিতার নাম|মাতার নাম|Father's Name|Mother's Name|নাম|Name|পিতা|মাতা|Father|Mother)\s*(?:[:ঃ\-]+|\s)\s*/i,
      ''
    )
    .replace(/[।.,;:\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return PLACEHOLDER_RE.test(cleaned) ? '' : cleaned;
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

  const numMatch = cleaned.match(/^(\d{1,2})[\/\-\.\s]+(\d{1,2})[\/\-\.\s]+(\d{4})$/);
  if (numMatch) {
    return format(numMatch[1], numMatch[2], numMatch[3]);
  }

  const txtMatch = cleaned.match(
    /^(\d{1,2})(?:st|nd|rd|th|ই|শে|ঠা|রা|লা)?\s+([^\d\s]+)\s+(\d{4})$/i
  );
  if (txtMatch) {
    const mm = MONTH_MAP[txtMatch[2].toLowerCase()];
    if (mm) return format(txtMatch[1], mm, txtMatch[3]);
  }

  return cleaned;
}

const hasBanglaScript = (text: string) => /[\u0980-\u09FF]/.test(text);

function resolveBilingualPair(
  rawBangla: string,
  rawEnglish: string,
  rawGeneratedFlag?: boolean,
  allowEnglish = true
): { bangla: string; english: string; generated: boolean } {
  const cleanedBn = repairBrokenBanglaSpacing(cleanNameField(rawBangla));
  const cleanedEn = allowEnglish ? formatEnglishUpper(cleanNameField(rawEnglish)) : '';

  let bangla = cleanedBn;
  let english = cleanedEn;
  let generated = allowEnglish ? Boolean(rawGeneratedFlag) : false;

  // If caller passed English inside bangla field by mistake
  if (!english && bangla && !hasBanglaScript(bangla)) {
    if (allowEnglish) {
      english = formatEnglishUpper(bangla);
      bangla = '';
      generated = false;
    } else {
      bangla = '';
    }
  }

  // Double-layer guarantee: auto-transliterate in ALL CAPS when allowed, Bangla exists, and English is empty
  if (allowEnglish && !english && bangla) {
    english = formatEnglishUpper(transliterateBanglaNameToEnglish(bangla));
    generated = Boolean(english);
  }

  return { bangla, english, generated };
}

export function normalizeExtractedData(
  raw: LegacyCompatiblePersonData,
  padZeroOrOptions: boolean | NormalizeOptions = true,
  extraOptions?: NormalizeOptions
): ExtractedPersonData {
  const padZero =
    typeof padZeroOrOptions === 'boolean'
      ? padZeroOrOptions
      : (padZeroOrOptions.padZero ?? true);
  const includeParentEnglish =
    typeof padZeroOrOptions === 'object'
      ? (padZeroOrOptions.includeParentEnglish ?? true)
      : (extraOptions?.includeParentEnglish ?? true);

  const warnings: string[] = [];
  const documentType: DocumentType = raw.documentType ?? 'UNKNOWN';
  const rawUnion = (raw.unionName ?? '').replace(/\s+/g, ' ').trim();
  const unionName = PLACEHOLDER_RE.test(rawUnion) ? '' : rawUnion;
  const dob = normalizeDob(
    PLACEHOLDER_RE.test((raw.dob ?? '').trim()) ? '' : (raw.dob ?? ''),
    padZero
  );
  const idNumber = normalizeIdNumber(
    PLACEHOLDER_RE.test((raw.idNumber ?? '').trim()) ? '' : (raw.idNumber ?? '')
  );

  if (documentType === 'NID' && ![10, 13, 17].includes(idNumber.length)) {
    warnings.push(
      `NID নম্বরে ${idNumber.length}টি সংখ্যা পাওয়া গেছে (সাধারণত ১০, ১৩ বা ১৭ ডিজিট হয়)। অনুগ্রহ করে মিলিয়ে নিন।`
    );
  }

  const isBirthCert =
    documentType === 'BIRTH_CERT_DIGITAL' || documentType === 'BIRTH_CERT_OLD';
  const brcSegments = isBirthCert
    ? validateBirthRegNumber(idNumber, dob, documentType, unionName)
    : undefined;
  if (brcSegments && brcSegments.warnings.length > 0) {
    warnings.push(...brcSegments.warnings);
  }

  if (!/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(dob)) {
    warnings.push('জন্ম তারিখ সঠিকভাবে ফরম্যাট করা যায়নি—ম্যানুয়ালি দেখে নিন।');
  }

  const person = resolveBilingualPair(
    raw.banglaName ?? '',
    raw.englishName ?? '',
    raw.isEnglishNameGenerated,
    true
  );
  const father = resolveBilingualPair(
    raw.fatherNameBangla ?? raw.fatherName ?? '',
    raw.fatherNameEnglish ?? '',
    raw.isFatherEnglishGenerated,
    includeParentEnglish
  );
  const mother = resolveBilingualPair(
    raw.motherNameBangla ?? raw.motherName ?? '',
    raw.motherNameEnglish ?? '',
    raw.isMotherEnglishGenerated,
    includeParentEnglish
  );

  return {
    documentType,
    ...(unionName ? { unionName } : {}),
    banglaName: person.bangla,
    englishName: person.english,
    isEnglishNameGenerated: person.generated,
    fatherNameBangla: father.bangla,
    fatherNameEnglish: father.english,
    isFatherEnglishGenerated: father.generated,
    motherNameBangla: mother.bangla,
    motherNameEnglish: mother.english,
    isMotherEnglishGenerated: mother.generated,
    dob,
    idNumber,
    ...(brcSegments ? { brcSegments } : {}),
    warnings,
  };
}
