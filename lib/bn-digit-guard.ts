import type { DocumentType } from './normalize-bd-doc';

export interface Digit48MismatchCheck {
  hasMismatch: boolean;
  field: 'dob' | 'idNumber' | 'both' | null;
  dobYear: string;
  wordsYear: string;
  brcPrefixYear: string;
  suggestedDob?: string;
  suggestedIdNumber?: string;
  reason?: string;
}

const SCRIPT_DIGIT_MAP: Record<string, string> = {
  // Bengali digits ০-৯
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
  // Arabic-Indic ٠-٩
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  // Eastern Arabic-Indic ۰-۹
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
};

/**
 * Converts Bengali (০-৯) and Arabic-Indic numerals into ASCII 0-9
 * and strips whitespace and common separators (|, /, -, ., ,).
 */
export function convertOriginalScriptDigits(input: string): string {
  if (!input) return '';
  let out = '';
  for (const ch of input) {
    if (SCRIPT_DIGIT_MAP[ch] !== undefined) {
      out += SCRIPT_DIGIT_MAP[ch];
    } else if (ch >= '0' && ch <= '9') {
      out += ch;
    }
  }
  return out;
}

const BN_NUMBER_WORDS: Record<string, number> = {
  'শূন্য': 0,
  'শুন্য': 0,
  'এক': 1,
  'দুই': 2,
  'দু': 2,
  'তিন': 3,
  'চার': 4,
  'পাঁচ': 5,
  'পাচ': 5,
  'ছয়': 6,
  'ছয়': 6,
  'সাত': 7,
  'আট': 8,
  'নয়': 9,
  'নয়': 9,
  'দশ': 10,
  'এগার': 11,
  'এগারো': 11,
  'বার': 12,
  'বারো': 12,
  'তের': 13,
  'তেরো': 13,
  'চৌদ্দ': 14,
  'চউদ্দ': 14,
  'চোদ্দ': 14,
  'চৌদ': 14,
  'পনের': 15,
  'পনেরো': 15,
  'ষোল': 16,
  'ষোলো': 16,
  'সতের': 17,
  'সতেরো': 17,
  'আঠার': 18,
  'আঠারো': 18,
  'উনিশ': 19,
  'ঊনিশ': 19,
  'বিশ': 20,
  'কুড়ি': 20,
  'কুড়ি': 20,
  'একুশ': 21,
  'বাইশ': 22,
  'তেইশ': 23,
  'চব্বিশ': 24,
  'পঁচিশ': 25,
  'পচিশ': 25,
  'ছাব্বিশ': 26,
  'সাতাশ': 27,
  'সাতাইশ': 27,
  'আটাশ': 28,
  'আঠাশ': 28,
  'উনত্রিশ': 29,
  'ঊনত্রিশ': 29,
  'ত্রিশ': 30,
  'একত্রিশ': 31,
  'বত্রিশ': 32,
  'তেত্রিশ': 33,
  'চৌত্রিশ': 34,
  'পঁয়ত্রিশ': 35,
  'পঁয়ত্রিশ': 35,
  'পয়ত্রিশ': 35,
  'ছত্রিশ': 36,
  'সাঁইত্রিশ': 37,
  'সাইত্রিশ': 37,
  'আটত্রিশ': 38,
  'উনচল্লিশ': 39,
  'ঊনচল্লিশ': 39,
  'চল্লিশ': 40,
  'একচল্লিশ': 41,
  'বিয়াল্লিশ': 42,
  'বিয়াল্লিশ': 42,
  'তেতাল্লিশ': 43,
  'চুয়াল্লিশ': 44,
  'চুয়াল্লিশ': 44,
  'পঁয়তাল্লিশ': 45,
  'পঁয়তাল্লিশ': 45,
  'পয়তাল্লিশ': 45,
  'ছেচল্লিশ': 46,
  'সাতচল্লিশ': 47,
  'আটচল্লিশ': 48,
  'উনপঞ্চাশ': 49,
  'ঊনপঞ্চাশ': 49,
  'পঞ্চাশ': 50,
  'একান্ন': 51,
  'বায়ান্ন': 52,
  'বায়ান্ন': 52,
  'বাহান্ন': 52,
  'তিপ্পান্ন': 53,
  'চুয়ান্ন': 54,
  'চুয়ান্ন': 54,
  'পঞ্চান্ন': 55,
  'ছাপ্পান্ন': 56,
  'সাতান্ন': 57,
  'আটান্ন': 58,
  'উনষাট': 59,
  'ঊনষাট': 59,
  'ষাট': 60,
  'একষট্টি': 61,
  'বাষট্টি': 62,
  'তেষট্টি': 63,
  'চৌষট্টি': 64,
  'পঁয়ষট্টি': 65,
  'পঁয়ষট্টি': 65,
  'পয়ষট্টি': 65,
  'ছেষট্টি': 66,
  'সাতষট্টি': 67,
  'আটষট্টি': 68,
  'উনসত্তর': 69,
  'ঊনসত্তর': 69,
  'সত্তর': 70,
  'একাত্তর': 71,
  'বাহাত্তর': 72,
  'তিয়াত্তর': 73,
  'তিয়াত্তর': 73,
  'চুয়াত্তর': 74,
  'চুয়াত্তর': 74,
  'পঁচাত্তর': 75,
  'পচাত্তর': 75,
  'ছিয়াত্তর': 76,
  'ছিয়াত্তর': 76,
  'সাতাত্তর': 77,
  'আটাত্তর': 78,
  'আঠাত্তর': 78,
  'উনআশি': 79,
  'ঊনআশি': 79,
  'উনাশি': 79,
  'আশি': 80,
  'একাশি': 81,
  'বিরাশি': 82,
  'তিরাশি': 83,
  'চুরাশি': 84,
  'পঁচাশি': 85,
  'পচাশি': 85,
  'ছিয়াশি': 86,
  'ছিয়াশি': 86,
  'সাতাশি': 87,
  'আটাশি': 88,
  'আঠাশি': 88,
  'উননব্বই': 89,
  'ঊননব্বই': 89,
  'নব্বই': 90,
  'একানব্বই': 91,
  'বিরানব্বই': 92,
  'তিরানব্বই': 93,
  'চুরানব্বই': 94,
  'পঁচানব্বই': 95,
  'পচানব্বই': 95,
  'ছিয়ানব্বই': 96,
  'ছিয়ানব্বই': 96,
  'সাতানব্বই': 97,
  'আটানব্বই': 98,
  'নিরানব্বই': 99,
};

const EN_ONES: Record<string, number> = {
  zero: 0,
  oh: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
};

const EN_TENS: Record<string, number> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fourty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

function stripBanglaOrdinalSuffix(token: string): string {
  const withoutYearLabel = token.replace(/(?:সাল|সালে|খ্রিস্টাব্দ)$/u, '');
  if (
    BN_NUMBER_WORDS[withoutYearLabel] !== undefined ||
    ['হাজার', 'শত', 'শো', 'শ'].includes(withoutYearLabel)
  ) {
    return withoutYearLabel;
  }
  const stripped = withoutYearLabel.replace(/(?:ই|শে|ঠা|রা|লা)$/u, '');
  return BN_NUMBER_WORDS[stripped] !== undefined ? stripped : withoutYearLabel;
}

function parseBanglaYearTokens(tokens: string[]): number | null {
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = stripBanglaOrdinalSuffix(tokens[i]);
    const next = i + 1 < tokens.length ? stripBanglaOrdinalSuffix(tokens[i + 1]) : '';

    // Pattern: "<দুই/এক/তিন...> হাজার [সাল/সালে] [<rest>]"
    if (next === 'হাজার') {
      const thousands = BN_NUMBER_WORDS[tok];
      if (thousands === 1 || thousands === 2) {
        let year = thousands * 1000;
        let idx = i + 2;

        // Check for optional "<digit> শত/শো/শ" or glued "<digit>শো" (e.g. "এক হাজার নয় শত একাত্তর" / "এক হাজার নয়শো একাত্তর")
        if (idx < tokens.length) {
          const hTok = stripBanglaOrdinalSuffix(tokens[idx]);
          const gluedH = hTok.match(/^(.+?)(?:শত|শো|শ)$/u);
          if (gluedH) {
            const hCount = BN_NUMBER_WORDS[gluedH[1]];
            if (hCount !== undefined && hCount >= 1 && hCount <= 9) {
              year += hCount * 100;
              idx += 1;
            }
          } else if (idx + 1 < tokens.length) {
            const hCount = BN_NUMBER_WORDS[hTok];
            const hUnit = stripBanglaOrdinalSuffix(tokens[idx + 1]);
            if (hCount !== undefined && hCount >= 1 && hCount <= 9 && ['শত', 'শো', 'শ'].includes(hUnit)) {
              year += hCount * 100;
              idx += 2;
            }
          }
        }

        // Check remaining 0..99 tail (ignoring filler words like "সাল", "সালে", "এবং", "ও")
        while (idx < tokens.length) {
          const tail = stripBanglaOrdinalSuffix(tokens[idx]);
          if (!tail || ['সাল', 'সালে', 'খ্রি', 'খ্রিঃ', 'ও', 'এবং'].includes(tail)) {
            idx += 1;
            continue;
          }
          const val = BN_NUMBER_WORDS[tail];
          if (val !== undefined && val >= 0 && val <= 99) {
            year += val;
            break;
          }
          break;
        }

        if (year >= 1900 && year <= 2099) return year;
      }
    }

    // Pattern: "উনিশ শত একাত্তর" / "বিশ শত চার" / "উনিশশো চুরাশি"
    const gluedHundredMatch = tok.match(/^(.+?)(?:শত|শো|শ)$/u);
    if (gluedHundredMatch) {
      const prefixNum = BN_NUMBER_WORDS[gluedHundredMatch[1]];
      if (prefixNum !== undefined && prefixNum >= 19 && prefixNum <= 20) {
        let year = prefixNum * 100;
        if (next) {
          const rem = BN_NUMBER_WORDS[next];
          if (rem !== undefined && rem >= 0 && rem <= 99) {
            year += rem;
          }
        }
        if (year >= 1900 && year <= 2099) return year;
      }
    }

    if (['শত', 'শো', 'শ'].includes(next)) {
      const century = BN_NUMBER_WORDS[tok];
      if (century !== undefined && century >= 19 && century <= 20) {
        let year = century * 100;
        let idx = i + 2;
        while (idx < tokens.length) {
          const tail = stripBanglaOrdinalSuffix(tokens[idx]);
          if (!tail || ['সাল', 'সালে', 'ও', 'এবং'].includes(tail)) {
            idx += 1;
            continue;
          }
          const val = BN_NUMBER_WORDS[tail];
          if (val !== undefined && val >= 0 && val <= 99) {
            year += val;
          }
          break;
        }
        if (year >= 1900 && year <= 2099) return year;
      }
    }
  }
  return null;
}

function parseEnglishSubHundred(tokens: string[], startIdx: number): { value: number; consumed: number } | null {
  if (startIdx >= tokens.length) return null;
  const w1 = tokens[startIdx];
  if (EN_ONES[w1] !== undefined) {
    return { value: EN_ONES[w1], consumed: 1 };
  }
  if (EN_TENS[w1] !== undefined) {
    const base = EN_TENS[w1];
    const w2 = tokens[startIdx + 1];
    if (w2 && EN_ONES[w2] !== undefined && EN_ONES[w2] >= 1 && EN_ONES[w2] <= 9) {
      return { value: base + EN_ONES[w2], consumed: 2 };
    }
    return { value: base, consumed: 1 };
  }
  return null;
}

const EN_MONTH_WORDS = new Set([
  'jan', 'january', 'feb', 'february', 'mar', 'march', 'apr', 'april',
  'may', 'jun', 'june', 'jul', 'july', 'aug', 'august',
  'sep', 'sept', 'september', 'oct', 'october', 'nov', 'november', 'dec', 'december',
  'of',
]);

function parseEnglishYearTokens(tokens: string[]): number | null {
  // Pass 1: Explicit millennium phrases ("two thousand ...", "one thousand nine hundred ...")
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    const next = tokens[i + 1];

    if ((tok === 'two' || tok === 'one') && next === 'thousand') {
      const baseThousands = tok === 'two' ? 2000 : 1000;
      let year = baseThousands;
      let idx = i + 2;
      if (tokens[idx] === 'and') idx += 1;

      if (tokens[idx] && EN_ONES[tokens[idx]] !== undefined && tokens[idx + 1] === 'hundred') {
        year += EN_ONES[tokens[idx]] * 100;
        idx += 2;
        if (tokens[idx] === 'and') idx += 1;
      }

      const sub = parseEnglishSubHundred(tokens, idx);
      if (sub) {
        year += sub.value;
      }
      if (year >= 1900 && year <= 2099) return year;
    }
  }

  // Pass 2: Scan right-to-left for "nineteen ..." / "twenty ...", skipping day numbers followed by a month
  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    const tok = tokens[i];
    if (tok === 'nineteen' || tok === 'twenty') {
      const century = tok === 'nineteen' ? 1900 : 2000;
      let idx = i + 1;
      if (tokens[idx] === 'hundred') {
        idx += 1;
        if (tokens[idx] === 'and') idx += 1;
        if (idx >= tokens.length) return century;
      }
      if (tokens[idx] === 'oh' && tokens[idx + 1] && EN_ONES[tokens[idx + 1]] !== undefined) {
        const ones = EN_ONES[tokens[idx + 1]];
        if (ones >= 0 && ones <= 9) return century + ones;
      }
      const sub = parseEnglishSubHundred(tokens, idx);
      if (sub) {
        const afterSub = tokens[idx + sub.consumed];
        if (afterSub && EN_MONTH_WORDS.has(afterSub)) {
          continue;
        }
        const candidate = century + sub.value;
        if (candidate >= 1900 && candidate <= 2099) return candidate;
      }
    }
  }
  return null;
}

/**
 * Extracts a 4-digit birth year (1900–2099) from a spelled-out Bengali or English `dobInWords` string
 * (or embedded 4-digit Bengali/ASCII numerals). Returns null if no reliable year can be parsed.
 */
export function extractYearFromWords(dobInWords: string): string | null {
  if (!dobInWords || !dobInWords.trim()) return null;

  const normalized = dobInWords
    .normalize('NFC')
    .replace(/[।,.;:()[\]{}"'\/\\\-–—|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized) return null;

  // 1. Direct 4-digit year in Bengali or ASCII numerals
  const asciiWithDigits = normalized.replace(/[০-৯]/g, (d) => SCRIPT_DIGIT_MAP[d] ?? d);
  const directMatch = asciiWithDigits.match(/\b(19\d{2}|20\d{2})\b/);
  if (directMatch) {
    return directMatch[1];
  }

  // 2. Bengali spelled-out year
  const bnTokens = normalized.split(' ').filter(Boolean);
  const bnYear = parseBanglaYearTokens(bnTokens);
  if (bnYear !== null) {
    return String(bnYear);
  }

  // 3. English spelled-out year
  const enTokens = normalized
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  const enYear = parseEnglishYearTokens(enTokens);
  if (enYear !== null) {
    return String(enYear);
  }

  return null;
}

function is48DigitPairMismatch(a: string, b: string): boolean {
  if (a.length !== b.length || a === b) return false;
  let saw48Swap = false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      if ((a[i] === '4' && b[i] === '8') || (a[i] === '8' && b[i] === '4')) {
        saw48Swap = true;
      }
    }
  }
  return saw48Swap;
}

/**
 * Returns true strictly when EVERY differing digit between equal-length strings `a` and `b`
 * is a `4 <-> 8` swap (e.g., `2018` vs `2014`, `2008` vs `2004`).
 */
export function isExclusive48Swap(a: string, b: string): boolean {
  if (!a || a.length !== b.length || a === b) return false;
  let sawSwap = false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      const is48 = (a[i] === '4' && b[i] === '8') || (a[i] === '8' && b[i] === '4');
      if (!is48) return false;
      sawSwap = true;
    }
  }
  return sawSwap;
}

function replaceDobYear(dob: string, year: string): string | undefined {
  const m = (dob || '').trim().match(/^(\d{1,2}\/\d{1,2}\/)(\d{4})$/);
  if (!m) return undefined;
  return `${m[1]}${year}`;
}

/**
 * Automatically corrects DOB year and/or 17-digit BRC prefix when `dobInWords` is present
 * and the mismatch is EXCLUSIVELY a `4 <-> 8` Bengali digit swap (`২০০৮/২০১৮` vs `2004/2014`).
 */
export function autoCorrect48UsingWords(params: {
  dob: string;
  dobInWords?: string;
  idNumber: string;
  documentType: DocumentType;
}): { dob: string; idNumber: string; autoFixes: string[] } {
  const wordsYear = params.dobInWords ? (extractYearFromWords(params.dobInWords) ?? '') : '';
  if (!wordsYear) {
    return { dob: params.dob, idNumber: params.idNumber, autoFixes: [] };
  }

  let nextDob = params.dob;
  let nextIdNumber = params.idNumber;
  let corrected = false;

  const dobYear = /^\d{1,2}\/\d{1,2}\/(\d{4})$/.exec((params.dob || '').trim())?.[1] ?? '';
  if (dobYear && isExclusive48Swap(dobYear, wordsYear)) {
    const replaced = replaceDobYear(params.dob, wordsYear);
    if (replaced) {
      nextDob = replaced;
      corrected = true;
    }
  }

  const isBirthCert =
    params.documentType === 'BIRTH_CERT_DIGITAL' ||
    params.documentType === 'BIRTH_CERT_OLD';
  const idDigits = convertOriginalScriptDigits(params.idNumber || '');
  if (isBirthCert && idDigits.length === 17 && isExclusive48Swap(idDigits.slice(0, 4), wordsYear)) {
    nextIdNumber = `${wordsYear}${idDigits.slice(4)}`;
    corrected = true;
  }

  return {
    dob: nextDob,
    idNumber: nextIdNumber,
    autoFixes: corrected
      ? [`কথায় সাল (${wordsYear}) মিলিয়ে ৪/৮ অটো-সংশোধন করা হয়েছে`]
      : [],
  };
}

/**
 * Non-destructively cross-checks `dobInWords` year against `dob` year and 17-digit BRC prefix year.
 * Strictly ignores `idNumber` prefix for non-BRC documents or non-17-digit BRCs.
 */
export function detect48DigitMismatch(params: {
  dob: string;
  dobInWords?: string;
  idNumber: string;
  documentType: DocumentType;
}): Digit48MismatchCheck {
  const dobYear = /^\d{1,2}\/\d{1,2}\/(\d{4})$/.exec((params.dob || '').trim())?.[1] ?? '';
  const wordsYear = params.dobInWords ? (extractYearFromWords(params.dobInWords) ?? '') : '';
  const idDigits = convertOriginalScriptDigits(params.idNumber || '');

  const isBirthCert =
    params.documentType === 'BIRTH_CERT_DIGITAL' ||
    params.documentType === 'BIRTH_CERT_OLD';
  const brcPrefixYear =
    isBirthCert && idDigits.length === 17 ? idDigits.slice(0, 4) : '';

  if (!wordsYear) {
    return {
      hasMismatch: false,
      field: null,
      dobYear,
      wordsYear: '',
      brcPrefixYear,
    };
  }

  const dobMismatch = Boolean(dobYear && dobYear !== wordsYear);
  const brcMismatch = Boolean(brcPrefixYear && brcPrefixYear !== wordsYear);

  if (!dobMismatch && !brcMismatch) {
    return {
      hasMismatch: false,
      field: null,
      dobYear,
      wordsYear,
      brcPrefixYear,
    };
  }

  const field: 'dob' | 'idNumber' | 'both' =
    dobMismatch && brcMismatch ? 'both' : dobMismatch ? 'dob' : 'idNumber';

  const suggestedDob = dobMismatch ? replaceDobYear(params.dob, wordsYear) : undefined;
  const suggestedIdNumber = brcMismatch ? `${wordsYear}${idDigits.slice(4)}` : undefined;

  const is48 =
    (dobMismatch && is48DigitPairMismatch(dobYear, wordsYear)) ||
    (brcMismatch && is48DigitPairMismatch(brcPrefixYear, wordsYear));

  let reason: string;
  if (field === 'both') {
    reason = is48
      ? `কথায় লেখা জন্ম সাল (${wordsYear}) এর সাথে জন্ম তারিখ (${dobYear}) ও নিবন্ধন নম্বরের সাল (${brcPrefixYear}) মিলছে না—বাংলা ৪ ও ৮ সংখ্যায় বিভ্রান্তি হতে পারে।`
      : `কথায় লেখা জন্ম সাল (${wordsYear}) এর সাথে জন্ম তারিখ (${dobYear}) ও নিবন্ধন নম্বরের সাল (${brcPrefixYear}) মিলছে না—কার্ড দেখে যাচাই করুন।`;
  } else if (field === 'dob') {
    reason = is48
      ? `কথায় লেখা জন্ম সাল (${wordsYear}) এর সাথে জন্ম তারিখের সাল (${dobYear}) মিলছে না—বাংলা ৪ ও ৮ সংখ্যায় বিভ্রান্তি হতে পারে।`
      : `কথায় লেখা জন্ম সাল (${wordsYear}) এর সাথে জন্ম তারিখের সাল (${dobYear}) মিলছে না—কার্ড দেখে যাচাই করুন।`;
  } else {
    reason = is48
      ? `কথায় লেখা জন্ম সাল (${wordsYear}) এর সাথে ১৭-ডিজিট নিবন্ধন নম্বরের প্রথম ৪ ডিজিট (${brcPrefixYear}) মিলছে না—বাংলা ৪ ও ৮ সংখ্যায় বিভ্রান্তি হতে পারে।`
      : `কথায় লেখা জন্ম সাল (${wordsYear}) এর সাথে ১৭-ডিজিট নিবন্ধন নম্বরের প্রথম ৪ ডিজিট (${brcPrefixYear}) মিলছে না—কার্ড দেখে যাচাই করুন।`;
  }

  return {
    hasMismatch: true,
    field,
    dobYear,
    wordsYear,
    brcPrefixYear,
    ...(suggestedDob ? { suggestedDob } : {}),
    ...(suggestedIdNumber ? { suggestedIdNumber } : {}),
    reason,
  };
}
