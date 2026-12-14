import { describe, expect, it } from 'vitest';
import {
  BEGAMPUR_GEO_CODE,
  formatEnglishUpper,
  validateBirthRegNumber,
} from '../bd-brc-validator';
import {
  apply48MismatchFix,
  cleanNameField,
  normalizeDob,
  normalizeExtractedData,
  normalizeIdNumber,
  reconcileBoxedIdNumber,
  toEnglishDigits,
  UNCLEAR_BOXED_ID_WARNING,
} from '../normalize-bd-doc';
import {
  buildVisionPrompt,
  buildVisionSchema,
  classifyProviderError,
  parseGeminiJsonSafe,
} from '../vision-engine';
import { COMPRESS_CONFIG } from '../compress-image';
import {
  computeAgeFromDob,
  repairBrokenBanglaSpacing,
  transliterateBanglaNameToEnglish,
  transliterateEnglishNameToBangla,
} from '../transliterate';

describe('toEnglishDigits', () => {
  it('converts Bangla digits to English digits', () => {
    expect(toEnglishDigits('০১২৩৪৫৬৭৮৯')).toBe('0123456789');
  });
});

describe('cleanNameField', () => {
  it('strips Bangla and English field labels while preserving name prefixes', () => {
    expect(cleanNameField('নাম: মোঃ নাইম ইসলাম।')).toBe('মোঃ নাইম ইসলাম');
    expect(cleanNameField('নামঃ মোছাঃ জামিলা আক্তার,')).toBe('মোছাঃ জামিলা আক্তার');
    expect(cleanNameField('পিতার নাম: মোঃ আনারুল হক')).toBe('মোঃ আনারুল হক');
    expect(cleanNameField('মাতার নামঃ মোছাঃ ফাতেমা খাতুন.')).toBe('মোছাঃ ফাতেমা খাতুন');
    expect(cleanNameField('Father: MD. HABIBUR RAHMAN')).toBe('MD. HABIBUR RAHMAN');
    expect(cleanNameField('মতিয়ার রহমান')).toBe('মতিয়ার রহমান');
  });
});

describe('repairBrokenBanglaSpacing', () => {
  it('joins OCR-split single Bengali akshars while preserving prefixes', () => {
    expect(repairBrokenBanglaSpacing('র জ ব')).toBe('রজব');
    expect(repairBrokenBanglaSpacing('আ ক্তা র')).toBe('আক্তার');
    expect(repairBrokenBanglaSpacing('মো ঃ র জ ব আ লী')).toBe('মোঃ রজব আলী');
    expect(repairBrokenBanglaSpacing('মো: বদর উদ্দিন')).toBe('মোঃ বদর উদ্দিন');
    expect(repairBrokenBanglaSpacing('মোছা: নারগিছ খাতুন')).toBe('মোছাঃ নারগিছ খাতুন');
  });
});

describe('normalizeIdNumber', () => {
  it('removes spaces, pipes, and hyphens and converts Bangla digits', () => {
    expect(normalizeIdNumber('375 128 1308')).toBe('3751281308');
    expect(normalizeIdNumber('২ ০ ১ ৫ ১ ৮ ১ ২ ৩ ২ ৩ ১ ০ ২ ৭ ৮ ৫')).toBe('20151812323102785');
    expect(normalizeIdNumber('২|০|১|৫|১|৮|১|২|৩|২|৩|১|০|২|৭|৮|৫')).toBe('20151812323102785');
  });
});

describe('normalizeDob and computeAgeFromDob', () => {
  it('normalizes text English and Bangla dates into zero-padded DD/MM/YYYY by default', () => {
    expect(normalizeDob('10 Jun 1971')).toBe('10/06/1971');
    expect(normalizeDob('১৩ই এপ্রিল ২০০১')).toBe('13/04/2001');
    expect(normalizeDob('১৩ই এপ্রিল ২০০১', false)).toBe('13/4/2001');
    expect(normalizeDob('২৩ | ০১ | ২০১৫')).toBe('23/01/2015');
  });

  it('computes age in full years accurately', () => {
    const refDate = new Date(2026, 11, 9); // 09 Dec 2026
    expect(computeAgeFromDob('23/01/2015', refDate)).toBe(11);
    expect(computeAgeFromDob('12/07/1953', refDate)).toBe(73);
    expect(computeAgeFromDob('invalid', refDate)).toBeNull();
  });
});

describe('normalizeExtractedData (8-field Family Card contract)', () => {
  it('auto-populates fatherNameEnglish and motherNameEnglish on Smart NID when Bangla-only', () => {
    const res = normalizeExtractedData({
      documentType: 'NID',
      banglaName: 'নাম: মোঃ বদর উদ্দিন।',
      englishName: 'MD BADUR UDDIN',
      isEnglishNameGenerated: false,
      fatherNameBangla: 'পিতা: চাঁদ আলী মন্ডল',
      fatherNameEnglish: '',
      isFatherEnglishGenerated: false,
      motherNameBangla: 'মাতা: খোদেজা খাতুন',
      motherNameEnglish: '',
      isMotherEnglishGenerated: false,
      dob: '10 Jun 1971',
      idNumber: '375 128 1308',
    });

    expect(res.banglaName).toBe('মোঃ বদর উদ্দিন');
    expect(res.englishName).toBe('MD BADUR UDDIN');
    expect(res.isEnglishNameGenerated).toBe(false);
    expect(res.fatherNameBangla).toBe('চাঁদ আলী মন্ডল');
    expect(res.fatherNameEnglish).toBe('CHAND ALI MONDAL');
    expect(res.isFatherEnglishGenerated).toBe(true);
    expect(res.motherNameBangla).toBe('খোদেজা খাতুন');
    expect(res.motherNameEnglish).toBe('KHODEJA KHATUN');
    expect(res.isMotherEnglishGenerated).toBe(true);
    expect(res.dob).toBe('10/06/1971');
    expect(res.idNumber).toBe('3751281308');
    expect(res.warnings).toEqual([]);
  });

  it('preserves exact printed English for bilingual Digital BRC with generated=false', () => {
    const res = normalizeExtractedData({
      documentType: 'BIRTH_CERT_DIGITAL',
      banglaName: 'জান্নাতুল মাওয়া রোজা',
      englishName: 'Jannatul Mawya Roza',
      isEnglishNameGenerated: false,
      fatherNameBangla: 'মো: রাসেল মিয়া',
      fatherNameEnglish: 'Md Rasel Mia',
      isFatherEnglishGenerated: false,
      motherNameBangla: 'মোছাঃ লাবনী খাতুন',
      motherNameEnglish: 'Mst Laboni Khatun',
      isMotherEnglishGenerated: false,
      dob: '21/06/2014',
      idNumber: '20141812323135866',
    });

    expect(res.warnings).toEqual([]);
    expect(res.englishName).toBe('JANNATUL MAWYA ROZA');
    expect(res.isEnglishNameGenerated).toBe(false);
    expect(res.fatherNameEnglish).toBe('MD RASEL MIA');
    expect(res.isFatherEnglishGenerated).toBe(false);
    expect(res.motherNameEnglish).toBe('MST LABONI KHATUN');
    expect(res.isMotherEnglishGenerated).toBe(false);
  });

  it('normalizes Old Boxed Bangla BRC and generates all 3 English names in UPPERCASE', () => {
    const res = normalizeExtractedData({
      documentType: 'BIRTH_CERT_OLD',
      banglaName: 'নাম: মোছাঃ জামিলা আক্তার',
      englishName: '',
      fatherNameBangla: 'পিতার নাম: মোঃ জামাল উদ্দীন',
      fatherNameEnglish: '',
      motherNameBangla: 'মাতার নাম: মোছাঃ বেলী খাতুন',
      motherNameEnglish: '',
      dob: '২৩ | ০১ | ২০১৫',
      idNumber: '২ ০ ১ ৫ ১ ৮ ১ ২ ৩ ২ ৩ ১ ০ ২ ৭ ৮ ৫',
    });

    expect(res.warnings).toEqual([]);
    expect(res.banglaName).toBe('মোছাঃ জামিলা আক্তার');
    expect(res.englishName).toBe('MST JAMILA AKTER');
    expect(res.isEnglishNameGenerated).toBe(true);
    expect(res.fatherNameEnglish).toBe('MD JAMAL UDDIN');
    expect(res.isFatherEnglishGenerated).toBe(true);
    expect(res.motherNameEnglish).toBe('MST BELI KHATUN');
    expect(res.isMotherEnglishGenerated).toBe(true);
    expect(res.dob).toBe('23/01/2015');
    expect(res.idNumber).toBe('20151812323102785');
  });

  it('emits warnings for invalid NID digit count, BRC year mismatch, and malformed DOB', () => {
    const badNid = normalizeExtractedData({
      documentType: 'NID',
      banglaName: 'মোঃ টেস্ট',
      dob: '10 Jun 1971',
      idNumber: '12345',
    });
    expect(badNid.warnings.length).toBe(1);

    const mismatchBrc = normalizeExtractedData({
      documentType: 'BIRTH_CERT_OLD',
      banglaName: 'মোঃ শিমুল হোসেন',
      dob: '21/06/2007',
      idNumber: '20092612626082617',
    });
    expect(mismatchBrc.warnings.some((w) => w.includes('মিলছে না'))).toBe(true);

    const badDob = normalizeExtractedData({
      documentType: 'UNKNOWN',
      dob: 'invalid-date',
      idNumber: '1234567890',
    });
    expect(badDob.warnings.some((w) => w.includes('জন্ম তারিখ'))).toBe(true);
  });
});

describe('API error classification, transliteration, and truncated JSON recovery', () => {
  it('classifies 429 quota and 401 invalid key errors accurately', () => {
    const quota = classifyProviderError({ status: 429, message: 'RESOURCE_EXHAUSTED: Quota exceeded' });
    expect(quota.kind).toBe('quota');
    expect(quota.status).toBe(429);

    const auth = classifyProviderError({ status: 401, message: 'API_KEY_INVALID' });
    expect(auth.kind).toBe('auth');
    expect(auth.status).toBe(401);
  });

  it('recovers 8 fields from truncated JSON output', () => {
    const truncated =
      '```json\n{"verbatimLines":"নাম মোঃ বদর উদ্দিন","documentType":"NID","banglaName":"মোঃ বদর উদ্দিন","englishName":"MD BADUR UDDIN","isEnglishNameGenerated":false,"fatherNameBangla":"চাঁদ আলী মন্ডল","dob":"12/07/1953","idNumber":"1951386794';
    const parsed = parseGeminiJsonSafe(truncated);
    expect(parsed.documentType).toBe('NID');
    expect(parsed.banglaName).toBe('মোঃ বদর উদ্দিন');
    expect(parsed.fatherNameBangla).toBe('চাঁদ আলী মন্ডল');
    expect(parsed.idNumber).toBe('1951386794');
    expect(parsed.dob).toBe('12/07/1953');
  });

  it('transliterates rare and common Bangla names cleanly in UPPERCASE', () => {
    expect(transliterateBanglaNameToEnglish('মো ঃ র জ ব আ লী')).toBe('MD ROJOB ALI');
    expect(transliterateBanglaNameToEnglish('মোছাঃ নারগিছ খাতুন')).toBe('MST NARGIS KHATUN');
  });
});

describe('v3.0 ALL-CAPS enforcement & non-hallucinating BRC validator', () => {
  it('forces ALL CAPS across person, father, and mother names including auto-transliteration', () => {
    expect(formatEnglishUpper("Name: Md Naim Islam.")).toBe('MD NAIM ISLAM');
    const normalized = normalizeExtractedData({
      documentType: 'NID',
      banglaName: 'মোঃ নাইম ইসলাম',
      englishName: 'Md Naim Islam',
      isEnglishNameGenerated: false,
      fatherNameBangla: 'মোঃ মছেদ',
      fatherNameEnglish: '',
      motherNameBangla: 'মোছাঃ নারগিছ খাতুন',
      motherNameEnglish: '',
      dob: '10/06/1971',
      idNumber: '3751281308',
    });
    expect(normalized.englishName).toBe('MD NAIM ISLAM');
    expect(normalized.isEnglishNameGenerated).toBe(false);
    expect(normalized.fatherNameEnglish).toBe('MD MOSAD');
    expect(normalized.isFatherEnglishGenerated).toBe(true);
    expect(normalized.motherNameEnglish).toBe('MST NARGIS KHATUN');
    expect(normalized.isMotherEnglishGenerated).toBe(true);

    // Sanitizes literal "null" or "N/A" returned by LLM JSON instead of rendering "NULL"
    const nullSanitized = normalizeExtractedData({
      documentType: 'NID',
      unionName: 'null',
      banglaName: 'মোঃ বদর উদ্দিন',
      englishName: 'MD BADUR UDDIN',
      isEnglishNameGenerated: false,
      fatherNameBangla: 'চাঁদ আলী মন্ডল',
      fatherNameEnglish: 'null',
      motherNameBangla: 'খোদেজা খাতুন',
      motherNameEnglish: 'N/A',
      dob: '12 Jul 1953',
      idNumber: '195 138 6794',
    });
    expect(nullSanitized.unionName).toBeUndefined();
    expect(nullSanitized.fatherNameEnglish).toBe('CHAND ALI MONDAL');
    expect(nullSanitized.isFatherEnglishGenerated).toBe(true);
    expect(nullSanitized.motherNameEnglish).toBe('KHODEJA KHATUN');
    expect(nullSanitized.isMotherEnglishGenerated).toBe(true);
  });

  it('validates 17-digit Begampur BRC without mutating or hallucinating digits', () => {
    const valid = validateBirthRegNumber(
      '20111812323115009',
      '30/12/2011',
      'BIRTH_CERT_DIGITAL',
      '৫নং বেগমপুর ইউনিয়ন পরিষদ'
    );
    expect(valid.isSeventeenDigit).toBe(true);
    expect(valid.yearPart).toBe('2011');
    expect(valid.geoCodePart).toBe(BEGAMPUR_GEO_CODE);
    expect(valid.serialPart).toBe('115009');
    expect(valid.expectedYear).toBe('2011');
    expect(valid.yearOk).toBe(true);
    expect(valid.yearMatchesDob).toBe(true);
    expect(valid.isBegampurCode).toBe(true);
    expect(valid.needsCheck).toBe(false);
    expect(valid.warnings).toEqual([]);

    // Valid non-Begampur 17-digit BRC does NOT falsely trigger needsCheck
    const validOtherUnion = validateBirthRegNumber(
      '20112612626115009',
      '30/12/2011',
      'BIRTH_CERT_DIGITAL',
      'শ্যামপুর ইউনিয়ন পরিষদ'
    );
    expect(validOtherUnion.isSeventeenDigit).toBe(true);
    expect(validOtherUnion.expectedYear).toBe('2011');
    expect(validOtherUnion.yearOk).toBe(true);
    expect(validOtherUnion.isBegampurCode).toBe(false);
    expect(validOtherUnion.needsCheck).toBe(false);
    expect(validOtherUnion.warnings).toEqual([]);

    // Green-line damaged year digit: NEVER mutate idNumber, emit clear warning instead
    const damaged = normalizeExtractedData({
      documentType: 'BIRTH_CERT_OLD',
      unionName: '৫নং বেগমপুর ইউনিয়ন পরিষদ',
      banglaName: 'মোঃ সহিব হোসেন',
      dob: '30/12/2011',
      idNumber: '20171812323115009',
    });
    expect(damaged.idNumber).toBe('20171812323115009');
    expect(damaged.brcSegments?.expectedYear).toBe('2011');
    expect(damaged.brcSegments?.yearOk).toBe(false);
    expect(damaged.brcSegments?.yearMatchesDob).toBe(false);
    expect(damaged.brcSegments?.needsCheck).toBe(true);
    expect(damaged.warnings.some((w) => w.includes('2011') && w.includes('2017'))).toBe(true);

    // Wrong Begampur union geo code: NEVER mutate idNumber, flag 1812323 warning
    const wrongUnion = normalizeExtractedData({
      documentType: 'BIRTH_CERT_DIGITAL',
      unionName: '5 No Begampur Union Parishad',
      banglaName: 'মোঃ ওয়ালিদ হোসেন',
      dob: '30/12/2011',
      idNumber: '20111812823115009',
    });
    expect(wrongUnion.idNumber).toBe('20111812823115009');
    expect(wrongUnion.brcSegments?.isBegampurCode).toBe(false);
    expect(wrongUnion.brcSegments?.needsCheck).toBe(true);
    expect(wrongUnion.warnings.some((w) => w.includes('1812323'))).toBe(true);

    // 13-digit and 15-digit non-17-digit BRCs set isSeventeenDigit=false & needsCheck=true without mutation
    const old13 = validateBirthRegNumber('1995181232301', '10/05/1995', 'BIRTH_CERT_OLD');
    expect(old13.isSeventeenDigit).toBe(false);
    expect(old13.yearOk).toBe(true);
    expect(old13.yearMatchesDob).toBe(true);
    expect(old13.needsCheck).toBe(true);
    expect(old13.warnings).toEqual([]);

    const short15 = validateBirthRegNumber('201118123231150', '30/12/2011', 'BIRTH_CERT_OLD');
    expect(short15.isSeventeenDigit).toBe(false);
    expect(short15.needsCheck).toBe(true);
    expect(short15.warnings.length).toBe(1);

    // Unknown/malformed DOB produces expectedYear='' and yearOk=null / yearMatchesDob=null
    const unknownDob = validateBirthRegNumber('20111812323115009', '', 'BIRTH_CERT_DIGITAL');
    expect(unknownDob.expectedYear).toBe('');
    expect(unknownDob.yearOk).toBeNull();
    expect(unknownDob.yearMatchesDob).toBeNull();
    expect(unknownDob.needsCheck).toBe(false);

    // Non-BRC document types return neutral BrcSegmentCheck with needsCheck=false
    const nidCheck = validateBirthRegNumber('3751281308', '10/06/1971', 'NID');
    expect(nidCheck.isSeventeenDigit).toBe(false);
    expect(nidCheck.needsCheck).toBe(false);
    expect(nidCheck.warnings).toEqual([]);
  });
});

describe('v3.1 Selective Parent English Dual-Mode (low-token vs full)', () => {
  it('omits parent English fields in dynamic schema & normalizer when includeParentEnglish is false', () => {
    const compactSchema = buildVisionSchema(false);
    expect(compactSchema.required).not.toContain('fatherNameEnglish');
    expect(compactSchema.required).not.toContain('motherNameEnglish');

    const fullSchema = buildVisionSchema(true);
    expect(fullSchema.required).toContain('fatherNameEnglish');
    expect(fullSchema.required).toContain('motherNameEnglish');

    const promptCompact = buildVisionPrompt(false);
    expect(promptCompact).toContain('Mother ("মাতা") is printed ABOVE Father ("পিতা")');
    expect(promptCompact).toContain('Do NOT generate fatherNameEnglish or motherNameEnglish');

    const result = normalizeExtractedData(
      {
        documentType: 'NID',
        banglaName: 'মোঃ নাইম ইসলাম',
        englishName: 'Md Naim Islam',
        isEnglishNameGenerated: false,
        fatherNameBangla: 'মোঃ মছেদ',
        motherNameBangla: 'মোছাঃ নারগিছ খাতুন',
        dob: '13/04/2001',
        idNumber: '375 128 1308',
      },
      { padZero: true, includeParentEnglish: false }
    );

    expect(result.banglaName).toBe('মোঃ নাইম ইসলাম');
    expect(result.englishName).toBe('MD NAIM ISLAM');
    expect(result.fatherNameBangla).toBe('মোঃ মছেদ');
    expect(result.motherNameBangla).toBe('মোছাঃ নারগিছ খাতুন');
    expect(result.fatherNameEnglish).toBe('');
    expect(result.motherNameEnglish).toBe('');
    expect(result.isFatherEnglishGenerated).toBe(false);
    expect(result.isMotherEnglishGenerated).toBe(false);
    expect(result.dob).toBe('13/04/2001');
    expect(result.idNumber).toBe('3751281308');
  });
});

describe('v4.0 boxedDigitsSpaced reconciliation & compression config', () => {
  it('recovers missing digit from valid 17-digit boxedDigitsSpaced and 10-digit NID', () => {
    const res = normalizeExtractedData({
      documentType: 'BIRTH_CERT_OLD',
      banglaName: 'মোছাঃ জামিলা আক্তার',
      dob: '23/01/2015',
      boxedDigitsSpaced: '২ ০ ১ ৫ ১ ৮ ১ ২ ৩ ২ ৩ ১ ০ ২ ৭ ৮ ৫',
      idNumber: '2015181232310278', // 16 digits (dropped last digit)
    });
    expect(res.idNumber).toBe('20151812323102785');
    expect(res.brcSegments?.isSeventeenDigit).toBe(true);
    expect(res.warnings).toEqual([]);

    const nidRecovered = normalizeExtractedData({
      documentType: 'NID',
      banglaName: 'মোঃ বদর উদ্দিন',
      dob: '10/06/1971',
      boxedDigitsSpaced: '3 7 5 1 2 8 1 3 0 8',
      idNumber: '375128130', // 9 digits (missing last digit)
    });
    expect(nidRecovered.idNumber).toBe('3751281308');
    expect(nidRecovered.warnings).toEqual([]);
  });

  it('keeps valid idNumber when boxedDigitsSpaced is incomplete (without ?) and falls back when both invalid', () => {
    const keepValidId = reconcileBoxedIdNumber('3751281308', '3 7 5 1 2 8 1 3 0', 'NID');
    expect(keepValidId.idNumber).toBe('3751281308');
    expect(keepValidId.warnings).toEqual([]);

    const bothInvalid = reconcileBoxedIdNumber('', '1 2 3 4 5', 'NID');
    expect(bothInvalid.idNumber).toBe('12345');
  });

  it('never fabricates ? digits and always emits unclear-box warning even when idNumber has valid length', () => {
    const withIncompleteId = reconcileBoxedIdNumber(
      '2015181232310275',
      '2 0 1 5 1 8 1 2 3 2 3 1 0 2 7 ? 5',
      'BIRTH_CERT_OLD'
    );
    expect(withIncompleteId.idNumber).toBe('2015181232310275');
    expect(withIncompleteId.warnings).toContain(UNCLEAR_BOXED_ID_WARNING);

    const withValidIdStillWarns = reconcileBoxedIdNumber(
      '20151812323102785',
      '২ ০ ১ ৫ ১ ৮ ১ ২ ৩ ২ ৩ ১ ০ ২ ৭ ? ৫',
      'BIRTH_CERT_OLD'
    );
    expect(withValidIdStillWarns.idNumber).toBe('20151812323102785');
    expect(withValidIdStillWarns.warnings).toContain(UNCLEAR_BOXED_ID_WARNING);

    const normalizedWithQuestion = normalizeExtractedData({
      documentType: 'BIRTH_CERT_OLD',
      banglaName: 'মোঃ টেস্ট নাম',
      dob: '23/01/2015',
      boxedDigitsSpaced: '2 0 1 5 1 8 1 2 3 2 3 1 0 2 7 ? 5',
      idNumber: '20151812323102785',
    });
    expect(normalizedWithQuestion.idNumber).toBe('20151812323102785');
    expect(normalizedWithQuestion.warnings).toContain(UNCLEAR_BOXED_ID_WARNING);
  });

  it('prefers boxedDigitsSpaced and emits discrepancy warning when both valid lengths disagree', () => {
    const res = normalizeExtractedData({
      documentType: 'BIRTH_CERT_OLD',
      banglaName: 'মোঃ শিমুল হোসেন',
      dob: '23/01/2015',
      boxedDigitsSpaced: '2 0 1 5 1 8 1 2 3 2 3 1 0 2 7 8 5',
      idNumber: '20151812323102786',
    });
    expect(res.idNumber).toBe('20151812323102785');
    expect(res.warnings.some((w) => w.includes('অমিল'))).toBe(true);
  });

  it('respects skipBoxedReconcile so user edits and manual assist are never overwritten or warned for ?', () => {
    const res = normalizeExtractedData(
      {
        documentType: 'BIRTH_CERT_OLD',
        banglaName: 'মোঃ শিমুল হোসেন',
        dob: '23/01/2015',
        boxedDigitsSpaced: '2 0 1 7 1 8 1 2 8 2 3 1 ? 2 7 8 5',
        idNumber: '20151812323102785',
      },
      { padZero: true, includeParentEnglish: false, skipBoxedReconcile: true }
    );
    expect(res.idNumber).toBe('20151812323102785');
    expect(res.warnings).not.toContain(UNCLEAR_BOXED_ID_WARNING);
  });

  it('exports v5.0 compression config (1800px, 0.92 JPEG quality, 1.2MB soft cap)', () => {
    expect(COMPRESS_CONFIG.maxDimension).toBe(1800);
    expect(COMPRESS_CONFIG.jpegQuality).toBe(0.92);
    expect(COMPRESS_CONFIG.softMaxBytes).toBe(1200 * 1024);
  });
});

describe('v5.0 bidirectional script generation & apply48MismatchFix', () => {
  it('generates ALL CAPS English from BANGLA_ONLY and natural Bangla from ENGLISH_ONLY', () => {
    expect(transliterateEnglishNameToBangla('MD KAMAL HOSSAIN')).toBe('মোঃ কামাল হোসেন');
    expect(transliterateEnglishNameToBangla('MST FATEMA KHATUN')).toBe('মোছাঃ ফাতেমা খাতুন');

    const banglaOnly = normalizeExtractedData({
      documentType: 'BIRTH_CERT_OLD',
      detectedScript: 'BANGLA_ONLY',
      banglaName: 'মোঃ কামাল হোসেন',
      englishName: '',
      fatherNameBangla: 'মোঃ জামাল উদ্দীন',
      fatherNameEnglish: '',
      motherNameBangla: 'মোছাঃ ফাতেমা খাতুন',
      motherNameEnglish: '',
      dob: '21/06/2014',
      idNumber: '20141812323132621',
    });
    expect(banglaOnly.isBanglaNameGenerated).toBe(false);
    expect(banglaOnly.englishName).toBe('MD KAMAL HOSSAIN');
    expect(banglaOnly.isEnglishNameGenerated).toBe(true);
    expect(banglaOnly.fatherNameEnglish).toBe('MD JAMAL UDDIN');
    expect(banglaOnly.isFatherEnglishGenerated).toBe(true);
    expect(banglaOnly.motherNameEnglish).toBe('MST FATEMA KHATUN');
    expect(banglaOnly.isMotherEnglishGenerated).toBe(true);

    // ENGLISH_ONLY without Bangla text -> transliterateEnglishNameToBangla() fallback sets all 3 Bangla flags
    const englishOnly = normalizeExtractedData(
      {
        documentType: 'BIRTH_CERT_DIGITAL',
        detectedScript: 'ENGLISH_ONLY',
        banglaName: '',
        englishName: 'Md Kamal Hossain',
        isEnglishNameGenerated: false,
        fatherNameBangla: '',
        fatherNameEnglish: 'Md Abdul Karim',
        isFatherEnglishGenerated: false,
        motherNameBangla: '',
        motherNameEnglish: 'Mst Salma Begum',
        isMotherEnglishGenerated: false,
        dob: '21/06/2014',
        idNumber: '20141812323132621',
      },
      { padZero: true, includeParentEnglish: true }
    );
    expect(englishOnly.englishName).toBe('MD KAMAL HOSSAIN');
    expect(englishOnly.isEnglishNameGenerated).toBe(false);
    expect(englishOnly.banglaName).toBe('মোঃ কামাল হোসেন');
    expect(englishOnly.isBanglaNameGenerated).toBe(true);
    expect(englishOnly.fatherNameBangla).toBe('মোঃ আব্দুল করিম');
    expect(englishOnly.isFatherBanglaGenerated).toBe(true);
    expect(englishOnly.motherNameBangla).toBe('মোছাঃ সালমা বেগম');
    expect(englishOnly.isMotherBanglaGenerated).toBe(true);
  });

  it('deterministically converts Bangla boxedDigitsSpaced to ASCII even when model idNumber has 4/8 error', () => {
    const res = normalizeExtractedData({
      documentType: 'BIRTH_CERT_OLD',
      unionName: '৫নং বেগমপুর ইউনিয়ন পরিষদ',
      banglaName: 'মোঃ টেস্ট নাম',
      dob: '21/06/2014',
      dobInWords: 'একুশ জুন দুই হাজার চৌদ্দ',
      boxedDigitsSpaced: '২ ০ ১ ৪ ১ ৮ ১ ২ ৩ ২ ৩ ১ ৩ ২ ৬ ২ ১',
      idNumber: '20181812323132621',
    });
    expect(res.idNumber).toBe('20141812323132621');
    expect(res.warnings).toEqual([]);
  });

  it('auto-corrects exclusive 4 <-> 8 year swaps from dobInWords with autoFixes badge, while preserving non-4/8 manual warnings', () => {
    const autoFixed = normalizeExtractedData({
      documentType: 'BIRTH_CERT_OLD',
      unionName: '৫নং বেগমপুর ইউনিয়ন পরিষদ',
      banglaName: 'মোঃ টেস্ট নাম',
      englishName: 'MD TEST NAME',
      isEnglishNameGenerated: false,
      fatherNameBangla: 'মোঃ পিতা',
      motherNameBangla: 'মোছাঃ মাতা',
      dob: '21/06/2018',
      dobInWords: 'একুশ জুন দুই হাজার চৌদ্দ',
      boxedDigitsSpaced: '২ ০ ১ ৮ ১ ৮ ১ ২ ৩ ২ ৩ ১ ৩ ২ ৬ ২ ১',
      idNumber: '20181812323132621',
    });

    expect(autoFixed.dob).toBe('21/06/2014');
    expect(autoFixed.idNumber).toBe('20141812323132621');
    expect(autoFixed.autoFixes).toEqual([
      'কথায় সাল (2014) মিলিয়ে ৪/৮ অটো-সংশোধন করা হয়েছে',
    ]);
    expect(autoFixed.digit48Check?.hasMismatch).toBe(false);
    expect(autoFixed.brcSegments?.yearMatchesDob).toBe(true);
    expect(autoFixed.warnings).toEqual([]);

    // Non-4/8 mismatch (e.g. 2015 vs 2014) must NOT silently auto-mutate; keep manual 1-tap fix
    const mismatched = normalizeExtractedData({
      documentType: 'BIRTH_CERT_OLD',
      unionName: '৫নং বেগমপুর ইউনিয়ন পরিষদ',
      banglaName: 'মোঃ টেস্ট নাম',
      dob: '21/06/2015',
      dobInWords: 'একুশ জুন দুই হাজার চৌদ্দ',
      boxedDigitsSpaced: '2 0 1 5 1 8 1 2 3 2 3 1 3 2 6 2 1',
      idNumber: '20151812323132621',
    });

    expect(mismatched.autoFixes).toBeUndefined();
    expect(mismatched.digit48Check?.hasMismatch).toBe(true);
    expect(mismatched.digit48Check?.field).toBe('both');
    expect(mismatched.digit48Check?.suggestedDob).toBe('21/06/2014');
    expect(mismatched.digit48Check?.suggestedIdNumber).toBe('20141812323132621');

    const fixed = apply48MismatchFix(mismatched, { padZero: true, includeParentEnglish: false });
    expect(fixed.dob).toBe('21/06/2014');
    expect(fixed.idNumber).toBe('20141812323132621');
    expect(fixed.boxedDigitsSpaced).toBeUndefined();
    expect(fixed.digit48Check?.hasMismatch).toBe(false);
    expect(fixed.brcSegments?.yearMatchesDob).toBe(true);
    expect(fixed.warnings).toEqual([]);
  });
});
