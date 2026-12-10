import { describe, expect, it } from 'vitest';
import {
  binarizeGrayscaleBuffer,
  mergeDualPassOcrResults,
  repairNumericOcrConfusions,
  transliterateBanglaToEnglish,
} from '../offline-ocr';

describe('repairNumericOcrConfusions', () => {
  it('fixes common Tesseract character confusions inside numeric strings', () => {
    expect(repairNumericOcrConfusions('19S 13B 6794')).toBe('195 138 6794');
    expect(repairNumericOcrConfusions('2O15 l812 323I O2785')).toBe('2015 1812 3231 02785');
    expect(repairNumericOcrConfusions('২০১০১৮১২৩২৩১০৪৪৭৯')).toBe('20101812323104479');
  });
});

describe('transliterateBanglaToEnglish', () => {
  it('transliterates common Bangladeshi prefixes and names cleanly in UPPERCASE', () => {
    expect(transliterateBanglaToEnglish('মোঃ নাইম ইসলাম')).toBe('MD NAIM ISLAM');
    expect(transliterateBanglaToEnglish('মোছাঃ ফাতেমা খাতুন')).toBe('MST FATEMA KHATUN');
    expect(transliterateBanglaToEnglish('মোঃ ফরহাদ হোসেন')).toBe('MD FARHAD HOSSAIN');
  });
});

describe('binarizeGrayscaleBuffer', () => {
  it('outputs crisp pure black (0) or pure white (255) pixels while removing light watermark', () => {
    const w = 32;
    const h = 32;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = (y * w + x) * 4;
        const isInk = x >= 10 && x <= 20 && y >= 10 && y <= 20;
        const val = isInk ? 25 : 210;
        rgba[idx] = val;
        rgba[idx + 1] = val;
        rgba[idx + 2] = val;
        rgba[idx + 3] = 255;
      }
    }

    const out = binarizeGrayscaleBuffer(rgba, w, h);
    expect(out[(15 * w + 15) * 4]).toBe(0);
    expect(out[(2 * w + 2) * 4]).toBe(255);
  });
});

describe('mergeDualPassOcrResults', () => {
  it('merges Pass 1 English/ID with Pass 2 Bangla names and generates parent English names', () => {
    const engText = `Government of the People's Republic of Bangladesh
National ID Card
Name: MD BADUR UDDIN
Date of Birth: 12 Jul 1953
NID No: 19S 13B 6794`;

    const benText = `নাম: মোঃ বদর উদ্দিন
পিতা: চাঁদ আলী মন্ডল
মাতা: খোদেজা খাতুন`;

    const merged = mergeDualPassOcrResults(engText, benText, true);
    expect(merged.documentType).toBe('NID');
    expect(merged.banglaName).toBe('মোঃ বদর উদ্দিন');
    expect(merged.englishName).toBe('MD BADUR UDDIN');
    expect(merged.isEnglishNameGenerated).toBe(false);
    expect(merged.fatherNameBangla).toBe('চাঁদ আলী মন্ডল');
    expect(merged.fatherNameEnglish).toBe('CHAND ALI MONDAL');
    expect(merged.isFatherEnglishGenerated).toBe(true);
    expect(merged.motherNameBangla).toBe('খোদেজা খাতুন');
    expect(merged.motherNameEnglish).toBe('KHODEJA KHATUN');
    expect(merged.isMotherEnglishGenerated).toBe(true);
    expect(merged.dob).toBe('12/07/1953');
    expect(merged.idNumber).toBe('1951386794');
  });

  it('auto-transliterates all 3 names in UPPERCASE when English names are absent', () => {
    const engText = `2015 1812 3231 02785
23/01/2015`;
    const benText = `নাম: মোছাঃ জামিলা আক্তার
পিতার নাম: মোঃ জামাল উদ্দীন
মাতার নাম: মোছাঃ বেলী খাতুন`;

    const merged = mergeDualPassOcrResults(engText, benText, true);
    expect(merged.banglaName).toBe('মোছাঃ জামিলা আক্তার');
    expect(merged.englishName).toBe('MST JAMILA AKTER');
    expect(merged.isEnglishNameGenerated).toBe(true);
    expect(merged.fatherNameEnglish).toBe('MD JAMAL UDDIN');
    expect(merged.motherNameEnglish).toBe('MST BELI KHATUN');
    expect(merged.dob).toBe('23/01/2015');
    expect(merged.idNumber).toBe('20151812323102785');
  });
});
