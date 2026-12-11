import { describe, expect, it } from 'vitest';
import {
  BEGAMPUR_GEO_CODE,
  formatEnglishUpper,
  validateBirthRegNumber,
} from '../bd-brc-validator';
import {
  cleanNameField,
  normalizeDob,
  normalizeExtractedData,
  normalizeIdNumber,
  toEnglishDigits,
} from '../normalize-bd-doc';
import {
  buildVisionPrompt,
  buildVisionSchema,
  classifyProviderError,
  parseGeminiJsonSafe,
} from '../ai-provider';
import { parseOfflineOcrText } from '../offline-ocr';
import {
  computeAgeFromDob,
  repairBrokenBanglaSpacing,
  transliterateBanglaNameToEnglish,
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

  it('parses offline Tesseract raw text into 8 structured NID fields', () => {
    const raw = `Government of the People's Republic of Bangladesh
National ID Card
নাম: মোঃ বদর উদ্দিন
Name: MD BADUR UDDIN
পিতা: চাঁদ আলী মন্ডল
মাতা: খোদেজা খাতুন
Date of Birth: 12 Jul 1953
NID No. 195 138 6794`;
    const parsed = parseOfflineOcrText(raw, true);
    expect(parsed.englishName).toBe('MD BADUR UDDIN');
    expect(parsed.fatherNameBangla).toBe('চাঁদ আলী মন্ডল');
    expect(parsed.fatherNameEnglish).toBe('CHAND ALI MONDAL');
    expect(parsed.motherNameBangla).toBe('খোদেজা খাতুন');
    expect(parsed.motherNameEnglish).toBe('KHODEJA KHATUN');
    expect(parsed.dob).toBe('12/07/1953');
    expect(parsed.idNumber).toBe('1951386794');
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
    expect(valid.yearMatchesDob).toBe(true);
    expect(valid.isBegampurCode).toBe(true);
    expect(valid.warnings).toEqual([]);

    // Green-line damaged year digit: NEVER mutate idNumber, emit clear warning instead
    const damaged = normalizeExtractedData({
      documentType: 'BIRTH_CERT_OLD',
      unionName: '৫নং বেগমপুর ইউনিয়ন পরিষদ',
      banglaName: 'মোঃ সহিব হোসেন',
      dob: '30/12/2011',
      idNumber: '20171812323115009',
    });
    expect(damaged.idNumber).toBe('20171812323115009');
    expect(damaged.brcSegments?.yearMatchesDob).toBe(false);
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
    expect(wrongUnion.warnings.some((w) => w.includes('1812323'))).toBe(true);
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
    expect(promptCompact).toContain('Do NOT generate English names for Father or Mother');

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

  it('handles Digital BRC where Mother is printed above Father and populates parent English when enabled', () => {
    const digitalBrcRaw = `Birth Registration Certificate
    Birth Registration Number 20081812323113247
    Date of Birth: 30/08/2008
    নাম: মোঃ ওয়ালিদ হোসেন
    Name: Md Oialid Hossen
    মাতা: মোছাঃ রেহেনা খাতুন
    Mother: Mst Rehana Khatun
    পিতা: মোঃ হাবিবুর রহমান
    Father: Md Habibur Rahman`;

    const parsed = parseOfflineOcrText(digitalBrcRaw, true, true);
    expect(parsed.documentType).toBe('BIRTH_CERT_DIGITAL');
    expect(parsed.motherNameBangla).toBe('মোছাঃ রেহেনা খাতুন');
    expect(parsed.motherNameEnglish).toBe('MST REHANA KHATUN');
    expect(parsed.fatherNameBangla).toBe('মোঃ হাবিবুর রহমান');
    expect(parsed.fatherNameEnglish).toBe('MD HABIBUR RAHMAN');
    expect(parsed.dob).toBe('30/08/2008');
    expect(parsed.idNumber).toBe('20081812323113247');
  });
});
