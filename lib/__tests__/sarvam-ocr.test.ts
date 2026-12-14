import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockDocAiParse,
  mockDocAiGetStatus,
  mockDocAiGetResults,
  mockChatCompletions,
  mockChatCompletionsV2,
} = vi.hoisted(() => ({
  mockDocAiParse: vi.fn(),
  mockDocAiGetStatus: vi.fn(),
  mockDocAiGetResults: vi.fn(),
  mockChatCompletions: vi.fn(),
  mockChatCompletionsV2: vi.fn(),
}));

vi.mock('sarvamai', () => ({
  SarvamAIClient: vi.fn(function MockSarvamClient() {
    return {
      docAi: {
        parse: mockDocAiParse,
        getStatus: mockDocAiGetStatus,
        getResults: mockDocAiGetResults,
      },
      chat: {
        completions: mockChatCompletions,
        completionsV2: mockChatCompletionsV2,
      },
    };
  }),
}));

import { extractWithSarvamVision, structureOcrTextWithSarvam } from '../sarvam-ocr';

describe('lib/sarvam-ocr.ts docAi preference & reasoning_effort hygiene', () => {
  beforeEach(() => {
    process.env.SARVAM_API_KEY = 'sk_test_sarvam_placeholder';
    mockDocAiParse.mockReset();
    mockDocAiGetStatus.mockReset();
    mockDocAiGetResults.mockReset();
    mockChatCompletions.mockReset();
    mockChatCompletionsV2.mockReset();
  });

  afterEach(() => {
    delete process.env.SARVAM_API_KEY;
    vi.restoreAllMocks();
  });

  it('extractWithSarvamVision({ preferDocAi: true }) invokes docAi.parse BEFORE completionsV2 and omits reasoning_effort: null on sarvam-105b', async () => {
    const callOrder: string[] = [];

    mockDocAiParse.mockImplementation(async () => {
      callOrder.push('docAi.parse');
      return { job_id: 'job-123', status: 'completed' };
    });
    mockDocAiGetResults.mockImplementation(async () => {
      callOrder.push('docAi.getResults');
      return {
        documents: [
          {
            pages: [
              {
                blocks: [{ text: 'নাম: মোঃ টেস্ট নাম\nজন্ম নিবন্ধন নম্বর: ২০১৪১৮১২৩২৩১৩২৬২১' }],
              },
            ],
          },
        ],
      };
    });
    mockChatCompletions.mockImplementation(async (payload: Record<string, unknown>) => {
      callOrder.push('chat.completions');
      expect(payload.model).toBe('sarvam-105b');
      expect('reasoning_effort' in payload).toBe(false);
      return {
        choices: [
          {
            message: {
              content: JSON.stringify({
                detectedScript: 'BANGLA_ONLY',
                rawIdDigitsOriginalScript: '২০১৪১৮১২৩২৩১৩২৬২১',
                rawDobOriginalScript: '২১-০৬-২০১৪',
                dobInWords: 'একুশ জুন দুই হাজার চৌদ্দ',
                boxedDigitsSpaced: '২ ০ ১ ৪ ১ ৮ ১ ২ ৩ ২ ৩ ১ ৩ ২ ৬ ২ ১',
                documentType: 'BIRTH_CERT_OLD',
                unionName: '৫নং বেগমপুর ইউনিয়ন পরিষদ',
                banglaName: 'মোঃ টেস্ট নাম',
                englishName: 'MD TEST NAME',
                isEnglishNameGenerated: true,
                fatherNameBangla: 'মোঃ পিতা',
                motherNameBangla: 'মোছাঃ মাতা',
                dob: '21/06/2014',
                idNumber: '20141812323132621',
              }),
            },
          },
        ],
      };
    });
    mockChatCompletionsV2.mockImplementation(async () => {
      callOrder.push('chat.completionsV2');
      return { choices: [] };
    });

    const result = await extractWithSarvamVision('AAAA', 'image/jpeg', {
      preferDocAi: true,
      timeoutMs: 15_000,
    });

    expect(callOrder).toEqual(['docAi.parse', 'docAi.getResults', 'chat.completions']);
    expect(mockChatCompletionsV2).not.toHaveBeenCalled();
    expect(result.mode).toBe('hybrid');
    expect(result.modelUsed).toBe('sarvam-vision-v1+sarvam-105b');
    expect(result.extracted?.idNumber).toBe('20141812323132621');

    // Direct structureOcrTextWithSarvam check also omits reasoning_effort
    const structured = await structureOcrTextWithSarvam('নাম: মোঃ টেস্ট নাম');
    expect(structured.banglaName).toBe('মোঃ টেস্ট নাম');
    const lastPayload = mockChatCompletions.mock.calls.at(-1)?.[0] as Record<string, unknown>;
    expect(lastPayload.reasoning_effort).toBeUndefined();
  });
});
