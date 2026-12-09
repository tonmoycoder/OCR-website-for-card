import { describe, expect, it } from 'vitest';
import {
  cleanNameField,
  normalizeDob,
  normalizeExtractedData,
  normalizeIdNumber,
  toEnglishDigits,
} from '../normalize-bd-doc';
import { classifyProviderError, parseGeminiJsonSafe } from '../ai-provider';
import { parseOfflineOcrText } from '../offline-ocr';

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

describe('normalizeIdNumber', () => {
  it('removes spaces, pipes, and hyphens and converts Bangla digits', () => {
    expect(normalizeIdNumber('375 128 1308')).toBe('3751281308');
    expect(normalizeIdNumber('২ ০ ১ ৫ ১ ৮ ১ ২ ৩ ২ ৩ ১ ০ ২ ৭ ৮ ৫')).toBe('20151812323102785');
    expect(normalizeIdNumber('২|০|১|৫|১|৮|১|২|৩|২|৩|১|০|২|৭|৮|৫')).toBe('20151812323102785');
    expect(normalizeIdNumber('২০১০১৮১২৩২৩১০৪৪৭৯')).toBe('20101812323104479');
  });
});

describe('normalizeDob', () => {
  it('normalizes text English and Bangla dates into zero-padded DD/MM/YYYY by default', () => {
    expect(normalizeDob('10 Jun 1971')).toBe('10/06/1971');
    expect(normalizeDob('03 Jun 1972')).toBe('03/06/1972');
    expect(normalizeDob('১৩ই এপ্রিল ২০০১')).toBe('13/04/2001');
    expect(normalizeDob('১৩ই এপ্রিল ২০০১', false)).toBe('13/4/2001');
  });

  it('normalizes boxed and hyphenated Bangla dates', () => {
    expect(normalizeDob('২৩ | ০১ | ২০১৫')).toBe('23/01/2015');
    expect(normalizeDob('২২ | ০৫ | ২০১১')).toBe('22/05/2011');
    expect(normalizeDob('১০-০২-২০১০')).toBe('10/02/2010');
    expect(normalizeDob('21/06/2014')).toBe('21/06/2014');
  });
});

describe('normalizeExtractedData', () => {
  it('cleanly normalizes a Smart NID extraction with zero warnings', () => {
    const res = normalizeExtractedData({
      documentType: 'NID',
      banglaName: 'নাম: মোঃ বদর উদ্দিন।',
      englishName: 'MD BADUR UDDIN',
      isEnglishNameGenerated: false,
      fatherName: 'পিতা: চাঁদ আলী মন্ডল',
      motherName: 'মাতা: খোদেজা খাতুন',
      dob: '10 Jun 1971',
      idNumber: '375 128 1308',
    });

    expect(res).toEqual({
      documentType: 'NID',
      banglaName: 'মোঃ বদর উদ্দিন',
      englishName: 'MD BADUR UDDIN',
      isEnglishNameGenerated: false,
      fatherName: 'চাঁদ আলী মন্ডল',
      motherName: 'খোদেজা খাতুন',
      dob: '10/06/1971',
      idNumber: '3751281308',
      warnings: [],
    });
  });

  it('cleanly normalizes a Digital BRC extraction', () => {
    const res = normalizeExtractedData({
      documentType: 'BIRTH_CERT_DIGITAL',
      banglaName: 'জান্নাতুল মাওয়া রোজা',
      englishName: 'Jannatul Mawya Roza',
      isEnglishNameGenerated: false,
      fatherName: 'মো: রাসেল মিয়া',
      motherName: 'মোছাঃ লাবনী খাতুন',
      dob: '21/06/2014',
      idNumber: '20141812323135866',
    });

    expect(res.warnings).toEqual([]);
    expect(res.dob).toBe('21/06/2014');
    expect(res.idNumber).toBe('20141812323135866');
    expect(res.englishName).toBe('JANNATUL MAWYA ROZA');
  });

  it('normalizes an Old Boxed Bangla BRC extraction and preserves generated flag', () => {
    const res = normalizeExtractedData({
      documentType: 'BIRTH_CERT_OLD',
      banglaName: 'নাম: মোঃ ফরহাদ হোসেন',
      englishName: 'Md Farhad Hossain',
      isEnglishNameGenerated: true,
      fatherName: 'পিতার নাম: মোঃ জহির আলম',
      motherName: 'মাতার নাম: মোছাঃ ফরিদা পারভীন',
      dob: '২৩ | ০১ | ২০১৫',
      idNumber: '২ ০ ১ ৫ ১ ৮ ১ ২ ৩ ২ ৩ ১ ০ ২ ৭ ৮ ৫',
    });

    expect(res.warnings).toEqual([]);
    expect(res.idNumber).toBe('20151812323102785');
    expect(res.dob).toBe('23/01/2015');
    expect(res.isEnglishNameGenerated).toBe(true);
  });

  it('emits warnings for invalid NID digit count, BRC year mismatch, and malformed DOB', () => {
    const badNid = normalizeExtractedData({
      documentType: 'NID',
      banglaName: 'মোঃ টেস্ট',
      englishName: 'MD TEST',
      isEnglishNameGenerated: false,
      fatherName: 'বাবা',
      motherName: 'মা',
      dob: '10 Jun 1971',
      idNumber: '12345',
    });
    expect(badNid.warnings.length).toBe(1);

    const mismatchBrc = normalizeExtractedData({
      documentType: 'BIRTH_CERT_OLD',
      banglaName: 'মোঃ শিমুল হোসেন',
      englishName: 'Md Shimul Hossain',
      isEnglishNameGenerated: true,
      fatherName: 'মোঃ সুবুর হোঃ',
      motherName: 'রুনা খাতুন',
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

describe('API error classification and truncated JSON recovery', () => {
  it('classifies 429 quota and 401 invalid key errors accurately', () => {
    const quota = classifyProviderError({ status: 429, message: 'RESOURCE_EXHAUSTED: Quota exceeded' });
    expect(quota.kind).toBe('quota');
    expect(quota.status).toBe(429);

    const auth = classifyProviderError({ status: 401, message: 'API_KEY_INVALID' });
    expect(auth.kind).toBe('auth');
    expect(auth.status).toBe(401);
  });

  it('recovers fields from truncated JSON output', () => {
    const truncated =
      '```json\n{"documentType":"NID","banglaName":"মোঃ বদর উদ্দিন","englishName":"MD BADUR UDDIN","isEnglishNameGenerated":false,"fatherName":"চাঁদ আলী মন্ডল","dob":"12/07/1953","idNumber":"1951386794';
    const parsed = parseGeminiJsonSafe(truncated);
    expect(parsed.documentType).toBe('NID');
    expect(parsed.banglaName).toBe('মোঃ বদর উদ্দিন');
    expect(parsed.englishName).toBe('MD BADUR UDDIN');
    expect(parsed.idNumber).toBe('1951386794');
    expect(parsed.dob).toBe('12/07/1953');
  });

  it('parses offline Tesseract raw text into structured NID fields', () => {
    const raw = `Government of the People's Republic of Bangladesh
National ID Card
নাম: মোঃ বদর উদ্দিন
Name: MD BADUR UDDIN
Date of Birth: 12 Jul 1953
NID No. 195 138 6794`;
    const parsed = parseOfflineOcrText(raw, true);
    expect(parsed.englishName).toBe('MD BADUR UDDIN');
    expect(parsed.dob).toBe('12/07/1953');
    expect(parsed.idNumber).toBe('1951386794');
    expect(parsed.warnings.length).toBeGreaterThan(0);
  });
});
