import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockExtractWithSarvamVision } = vi.hoisted(() => ({
  mockExtractWithSarvamVision: vi.fn(),
}));

vi.mock('../sarvam-ocr', async () => {
  const actual = await vi.importActual<typeof import('../sarvam-ocr')>('../sarvam-ocr');
  return {
    ...actual,
    extractWithSarvamVision: mockExtractWithSarvamVision,
  };
});

import { POST } from '@/app/api/scan/route';
import { clearProviderCooldowns } from '../vision-engine';

function makeJsonScanRequest(body: Record<string, unknown>) {
  return new NextRequest('http://localhost:3000/api/scan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('POST /api/scan route handler', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    clearProviderCooldowns();
    fetchMock.mockReset();
    mockExtractWithSarvamVision.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    delete process.env.APP_ACCESS_PIN;
    delete process.env.SARVAM_API_KEY;
    delete process.env.GEMINI_API_KEYS;
    delete process.env.GEMINI_API_KEY;
    for (let i = 1; i <= 10; i += 1) {
      delete process.env[`GEMINI_API_KEY_${i}`];
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('validates provider ("auto" | "gemini" | "sarvam") on JSON and FormData requests', async () => {
    const badJsonReq = makeJsonScanRequest({
      imageBase64: 'A'.repeat(20),
      mimeType: 'image/jpeg',
      provider: 'tesseract',
    });
    const badJsonRes = await POST(badJsonReq);
    expect(badJsonRes.status).toBe(400);
    const badJsonBody = await badJsonRes.json();
    expect(badJsonBody.ok).toBe(false);
    expect(badJsonBody.code).toBe('BAD_REQUEST');
    expect(badJsonBody.httpStatus).toBe(400);
    expect(badJsonBody.debugInfo).toBeDefined();

    const form = new FormData();
    form.append('image', new File([new Uint8Array(16)], 'card.jpg', { type: 'image/jpeg' }));
    form.append('provider', 'invalid-provider');
    const badFormReq = new NextRequest('http://localhost:3000/api/scan', {
      method: 'POST',
      body: form,
    });
    const badFormRes = await POST(badFormReq);
    expect(badFormRes.status).toBe(400);
    const badFormBody = await badFormRes.json();
    expect(badFormBody.code).toBe('BAD_REQUEST');
    expect(badFormBody.httpStatus).toBe(400);
  });

  it('returns httpStatus + structured debugInfo (providersTried, keysTried, errors) on 429 and 502', async () => {
    process.env.GEMINI_API_KEYS = 'AQ.key-1,AQ.key-2';

    fetchMock.mockImplementation(
      async () =>
        new Response(
          JSON.stringify({ error: { code: 429, message: 'RESOURCE_EXHAUSTED' } }),
          { status: 429, headers: { 'Content-Type': 'application/json' } }
        )
    );

    const quotaRes = await POST(
      makeJsonScanRequest({
        imageBase64: 'A'.repeat(20),
        mimeType: 'image/jpeg',
        provider: 'gemini',
      })
    );
    expect(quotaRes.status).toBe(429);
    const quotaJson = await quotaRes.json();
    expect(quotaJson.ok).toBe(false);
    expect(quotaJson.code).toBe('QUOTA_EXCEEDED');
    expect(quotaJson.httpStatus).toBe(429);
    expect(quotaJson.error).not.toMatch(/অফলাইন|offline|tesseract/i);
    expect(quotaJson.debugInfo.providersTried).toEqual(['gemini']);
    expect(quotaJson.debugInfo.keysTried).toEqual(['key#1', 'key#2']);
    expect(quotaJson.debugInfo.httpStatus).toBe(429);
    expect(quotaJson.debugInfo.errors.length).toBeGreaterThanOrEqual(2);

    clearProviderCooldowns();
    fetchMock.mockImplementation(
      async () =>
        new Response(
          JSON.stringify({ error: { code: 503, message: 'Service Unavailable' } }),
          { status: 503, headers: { 'Content-Type': 'application/json' } }
        )
    );

    const busyRes = await POST(
      makeJsonScanRequest({
        imageBase64: 'A'.repeat(20),
        mimeType: 'image/jpeg',
        provider: 'gemini',
      })
    );
    expect(busyRes.status).toBe(502);
    const busyJson = await busyRes.json();
    expect(busyJson.ok).toBe(false);
    expect(busyJson.code).toBe('UPSTREAM_BUSY');
    expect(busyJson.httpStatus).toBe(502);
    expect(busyJson.debugInfo.providersTried).toEqual(['gemini']);
    expect(busyJson.debugInfo.errors.length).toBe(3);
  });

  it('routes provider: "sarvam" directly to Sarvam AI and returns meta.providerUsed', async () => {
    process.env.SARVAM_API_KEY = 'sk_test_sarvam_key';
    mockExtractWithSarvamVision.mockResolvedValue({
      rawText: '{"banglaName":"মোঃ টেস্ট নাম"}',
      modelUsed: 'glm5.3-flash',
      latencyMs: 210,
      mode: 'vision-chat',
      extracted: {
        detectedScript: 'BANGLA_ONLY',
        rawIdDigitsOriginalScript: '৩ ৭ ৫ ১ ২ ৮ ১ ৩ ০ ৮',
        rawDobOriginalScript: '১০/০৬/১৯৭১',
        dobInWords: '',
        boxedDigitsSpaced: '',
        documentType: 'NID',
        unionName: '',
        banglaName: 'মোঃ টেস্ট নাম',
        englishName: 'MD TEST NAME',
        isEnglishNameGenerated: true,
        isBanglaNameGenerated: false,
        fatherNameBangla: 'মোঃ পিতার নাম',
        isFatherBanglaGenerated: false,
        fatherNameEnglish: '',
        isFatherEnglishGenerated: false,
        motherNameBangla: 'মোছাঃ মাতার নাম',
        isMotherBanglaGenerated: false,
        motherNameEnglish: '',
        isMotherEnglishGenerated: false,
        dob: '10/06/1971',
        idNumber: '3751281308',
      },
    });

    const res = await POST(
      makeJsonScanRequest({
        imageBase64: 'A'.repeat(20),
        mimeType: 'image/jpeg',
        provider: 'sarvam',
      })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.meta.providerUsed).toBe('sarvam');
    expect(body.modelUsed).toBe('glm5.3-flash');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
