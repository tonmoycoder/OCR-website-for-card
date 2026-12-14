import { describe, expect, it } from 'vitest';
import {
  convertOriginalScriptDigits,
  detect48DigitMismatch,
  extractYearFromWords,
} from '../bn-digit-guard';

describe('lib/bn-digit-guard.ts', () => {
  it('converts spaced Bengali and Arabic-Indic digits into continuous ASCII digits', () => {
    expect(convertOriginalScriptDigits('২ ০ ১ ৪ ১ ৮ ১ ২ ৩ ২ ৩ ১ ৩ ২ ৬ ২ ১')).toBe(
      '20141812323132621'
    );
    expect(convertOriginalScriptDigits('২|০|১|৮-১৮১/২৩২.৩১৩,২৬২১')).toBe(
      '20181812323132621'
    );
    expect(convertOriginalScriptDigits('٢٠١٤١٨')).toBe('201418');
  });

  it.each([
    ['একুশ জুন দুই হাজার চৌদ্দ', '2014'],
    ['উনিশ শত একাত্তর', '1971'],
    ['উনিশশো চুরাশি', '1984'],
    ['উনিশ শত পঁচানব্বই', '1995'],
    ['দুই হাজার চার', '2004'],
    ['দুই হাজার আট', '2008'],
    ['দুই হাজার আঠারো', '2018'],
    ['২১শে জুন দুই হাজার চৌদ্দ সাল', '2014'],
    ['twenty fourteen', '2014'],
    ['nineteen eighty four', '1984'],
    ['two thousand eight', '2008'],
    ['two thousand and fourteen', '2014'],
    ['21 June 2014', '2014'],
    ['২১ জুন ২০১৪', '2014'],
    ['', null],
    ['unknown words only', null],
  ])('extractYearFromWords(%j) -> %j', (input, expected) => {
    expect(extractYearFromWords(input)).toBe(expected);
  });

  it('detects 4 <-> 8 digit mismatches in DOB and 17-digit BRC prefix without mutating inputs', () => {
    const dobMismatch = detect48DigitMismatch({
      dob: '21/06/2018',
      dobInWords: 'একুশ জুন দুই হাজার চৌদ্দ',
      idNumber: '20141812323132621',
      documentType: 'BIRTH_CERT_OLD',
    });
    expect(dobMismatch.hasMismatch).toBe(true);
    expect(dobMismatch.field).toBe('dob');
    expect(dobMismatch.wordsYear).toBe('2014');
    expect(dobMismatch.dobYear).toBe('2018');
    expect(dobMismatch.brcPrefixYear).toBe('2014');
    expect(dobMismatch.suggestedDob).toBe('21/06/2014');
    expect(dobMismatch.suggestedIdNumber).toBeUndefined();
    expect(dobMismatch.reason).toContain('৪ ও ৮');

    const brcAndDobMismatch = detect48DigitMismatch({
      dob: '21/06/2018',
      dobInWords: 'একুশ জুন দুই হাজার চৌদ্দ',
      idNumber: '20181812323132621',
      documentType: 'BIRTH_CERT_DIGITAL',
    });
    expect(brcAndDobMismatch.hasMismatch).toBe(true);
    expect(brcAndDobMismatch.field).toBe('both');
    expect(brcAndDobMismatch.suggestedDob).toBe('21/06/2014');
    expect(brcAndDobMismatch.suggestedIdNumber).toBe('20141812323132621');

    const consistent = detect48DigitMismatch({
      dob: '21/06/2014',
      dobInWords: 'একুশ জুন দুই হাজার চৌদ্দ',
      idNumber: '20141812323132621',
      documentType: 'BIRTH_CERT_DIGITAL',
    });
    expect(consistent.hasMismatch).toBe(false);
    expect(consistent.field).toBeNull();
  });

  it('never checks idNumber prefix on NID or 13-digit BIRTH_CERT_OLD', () => {
    const nidCheck = detect48DigitMismatch({
      dob: '10/06/1971',
      dobInWords: 'দশ জুন উনিশ শত একাত্তর',
      idNumber: '3751281308',
      documentType: 'NID',
    });
    expect(nidCheck.hasMismatch).toBe(false);
    expect(nidCheck.brcPrefixYear).toBe('');

    const old13Check = detect48DigitMismatch({
      dob: '10/05/1995',
      dobInWords: 'দশ মে উনিশ শত পঁচানব্বই',
      idNumber: '2004181232301', // 13 digits, not 17
      documentType: 'BIRTH_CERT_OLD',
    });
    expect(old13Check.hasMismatch).toBe(false);
    expect(old13Check.brcPrefixYear).toBe('');
  });
});
