import fs from 'node:fs';
import path from 'node:path';
import { SarvamAIClient } from 'sarvamai';

const SECRET_VALUES = [
  process.env.SARVAM_API_KEY,
  process.env.GEMINI_API_KEY,
  process.env.GEMINI_API_KEY_2,
  ...(process.env.GEMINI_API_KEYS || '').split(','),
]
  .map((v) => (v || '').trim())
  .filter(Boolean);

function sanitize(input) {
  let out = String(input ?? '');
  for (const secret of SECRET_VALUES) {
    if (secret.length >= 6) {
      out = out.split(secret).join('[REDACTED]');
    }
  }
  return out;
}

const GEMINI_MODELS = [
  'gemini-3-flash-preview',
  'gemini-2.5-pro',
  'gemini-2.5-flash',
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
];

async function probeGeminiKey(label, apiKey) {
  if (!apiKey) {
    console.log(`[Gemini] ${label}: MISSING (not set in env)`);
    return [];
  }

  const sampleDir = path.join(process.cwd(), 'test-fixtures');
  const firstFixture = fs.existsSync(sampleDir)
    ? fs
        .readdirSync(sampleDir)
        .find((f) => /\.(jpe?g|png|webp)$/i.test(f))
    : null;
  const sampleB64 = firstFixture
    ? fs.readFileSync(path.join(sampleDir, firstFixture)).toString('base64')
    : '';

  const results = [];
  for (const model of GEMINI_MODELS) {
    const start = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const isGemini3Plus = model.startsWith('gemini-3') || model.startsWith('gemini-4');

    const parts = [];
    if (isGemini3Plus && sampleB64) {
      parts.push({
        inlineData: { mimeType: 'image/jpeg', data: sampleB64 },
        mediaResolution: { level: 'MEDIA_RESOLUTION_ULTRA_HIGH' },
      });
      parts.push({ text: 'Reply JSON {"status":"OK","banglaName":"..."}' });
    } else {
      parts.push({ text: 'Reply with OK' });
    }

    const generationConfig = isGemini3Plus
      ? { maxOutputTokens: 128 }
      : { temperature: 0, maxOutputTokens: 32 };

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig,
        }),
        signal: controller.signal,
      });

      const latencyMs = Date.now() - start;
      const bodyText = await res.text();
      let summary = '';
      try {
        const parsed = JSON.parse(bodyText);
        if (res.ok) {
          summary = parsed?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || 'OK';
        } else {
          summary = parsed?.error?.message || bodyText.slice(0, 180);
        }
      } catch {
        summary = bodyText.slice(0, 180);
      }

      const row = {
        label,
        model,
        status: res.status,
        ok: res.ok,
        latencyMs,
        summary: sanitize(summary).replace(/\s+/g, ' ').slice(0, 140),
      };
      results.push(row);
      console.log(
        `[Gemini] ${label} | model=${model} | status=${res.status} | ok=${res.ok} | latency=${latencyMs}ms | detail=${row.summary}`
      );
    } catch (err) {
      const latencyMs = Date.now() - start;
      const msg = sanitize(err instanceof Error ? err.message : String(err));
      results.push({ label, model, status: 0, ok: false, latencyMs, summary: msg });
      console.log(
        `[Gemini] ${label} | model=${model} | status=ERR | ok=false | latency=${latencyMs}ms | detail=${msg}`
      );
    } finally {
      clearTimeout(timer);
    }
  }
  return results;
}

async function probeSarvam() {
  const sarvamKey = (process.env.SARVAM_API_KEY || '').trim();
  if (!sarvamKey) {
    console.log('[Sarvam] SARVAM_API_KEY: MISSING (not set in env)');
    return { anySuccess: false };
  }

  const client = new SarvamAIClient({ apiSubscriptionKey: sarvamKey });
  let anySuccess = false;

  // 1. List V2 models
  try {
    const t0 = Date.now();
    const { data, rawResponse } = await client.chatCompletion.listModelsV2().withRawResponse();
    const latencyMs = Date.now() - t0;
    const ids = (data?.data || []).map((m) => m.id).join(', ');
    anySuccess = true;
    console.log(
      `[Sarvam] listModelsV2 (/v2/models) | status=${rawResponse.status} | latency=${latencyMs}ms | models=[${ids}]`
    );
  } catch (err) {
    console.log(
      `[Sarvam] listModelsV2 (/v2/models) | status=${err?.statusCode ?? 'ERR'} | detail=${sanitize(err?.message || String(err)).slice(0, 160)}`
    );
  }

  // 2. Chat completions (/v1/chat/completions): sarvam-105b (with reasoning off) and sarvam-m
  for (const model of ['sarvam-105b', 'sarvam-m']) {
    const t0 = Date.now();
    try {
      const { data, rawResponse } = await client.chat.completions({
        model,
        messages: [{ role: 'user', content: 'Reply with OK only.' }],
        reasoning_effort: model === 'sarvam-105b' ? null : undefined,
        max_tokens: 64,
        temperature: 0,
      }).withRawResponse();
      const latencyMs = Date.now() - t0;
      const reply = (data?.choices?.[0]?.message?.content || '').trim().replace(/\s+/g, ' ');
      anySuccess = true;
      console.log(
        `[Sarvam] chat.completions (/v1/chat/completions) | model=${model} | status=${rawResponse.status} | latency=${latencyMs}ms | reply=${sanitize(reply).slice(0, 80)}`
      );
    } catch (err) {
      const latencyMs = Date.now() - t0;
      console.log(
        `[Sarvam] chat.completions (/v1/chat/completions) | model=${model} | status=${err?.statusCode ?? 'ERR'} | latency=${latencyMs}ms | detail=${sanitize(err?.message || String(err)).replace(/\s+/g, ' ').slice(0, 140)}`
      );
    }
  }

  // 3. Translation & Transliteration (/translate, /transliterate)
  for (const model of ['mayura:v1', 'sarvam-translate:v1']) {
    const t0 = Date.now();
    try {
      const { data, rawResponse } = await client.text.translate({
        input: 'মোঃ রহিম উদ্দিন',
        source_language_code: 'bn-IN',
        target_language_code: 'en-IN',
        model,
      }).withRawResponse();
      const latencyMs = Date.now() - t0;
      anySuccess = true;
      console.log(
        `[Sarvam] text.translate (/translate) | model=${model} | status=${rawResponse.status} | latency=${latencyMs}ms | output=${sanitize(data?.translated_text || '')}`
      );
    } catch (err) {
      const latencyMs = Date.now() - t0;
      console.log(
        `[Sarvam] text.translate (/translate) | model=${model} | status=${err?.statusCode ?? 'ERR'} | latency=${latencyMs}ms | detail=${sanitize(err?.message || String(err)).replace(/\s+/g, ' ').slice(0, 140)}`
      );
    }
  }

  {
    const t0 = Date.now();
    try {
      const { data, rawResponse } = await client.text.transliterate({
        input: 'মোঃ রহিম উদ্দিন',
        source_language_code: 'bn-IN',
        target_language_code: 'en-IN',
      }).withRawResponse();
      const latencyMs = Date.now() - t0;
      anySuccess = true;
      console.log(
        `[Sarvam] text.transliterate (/transliterate) | status=${rawResponse.status} | latency=${latencyMs}ms | output=${sanitize(data?.transliterated_text || '')}`
      );
    } catch (err) {
      const latencyMs = Date.now() - t0;
      console.log(
        `[Sarvam] text.transliterate (/transliterate) | status=${err?.statusCode ?? 'ERR'} | latency=${latencyMs}ms | detail=${sanitize(err?.message || String(err)).replace(/\s+/g, ' ').slice(0, 140)}`
      );
    }
  }

  // 4. Pick smallest real IMG*.jpg (or fallback smallest jpg) in test-fixtures/
  const fixturesDir = path.join(process.cwd(), 'test-fixtures');
  let samplePath = null;
  if (fs.existsSync(fixturesDir)) {
    const allJpgs = fs
      .readdirSync(fixturesDir)
      .filter((f) => /\.(jpe?g|png)$/i.test(f))
      .map((f) => ({
        name: f,
        full: path.join(fixturesDir, f),
        size: fs.statSync(path.join(fixturesDir, f)).size,
      }))
      .sort((a, b) => a.size - b.size);
    const imgJpgs = allJpgs.filter((f) => f.name.startsWith('IMG'));
    samplePath = imgJpgs[0] || allJpgs[0] || null;
  }

  if (samplePath) {
    console.log(`[Sarvam] Using sample fixture: ${samplePath.name} (${samplePath.size} bytes)`);

    // 4a. Document Intelligence (/doc-ai/v1/job/parse) async latency check
    const docStart = Date.now();
    try {
      const fileBuf = fs.readFileSync(samplePath.full);
      const { data: startRes, rawResponse: startRaw } = await client.docAi.parse({
        file: [{ data: fileBuf, filename: samplePath.name, contentType: 'image/jpeg' }],
        language: 'bn-IN',
        output_format: 'json',
      }).withRawResponse();
      const submitMs = Date.now() - docStart;
      console.log(
        `[Sarvam] docAi.parse (/doc-ai/v1/job/parse) | status=${startRaw.status} | submitLatency=${submitMs}ms | initialStatus=${startRes.status}`
      );

      let finalStatus = startRes.status;
      const pollDeadline = docStart + 35_000;
      while (
        !['completed', 'partially_completed', 'failed', 'rejected'].includes(finalStatus) &&
        Date.now() < pollDeadline
      ) {
        await new Promise((r) => setTimeout(r, 1_500));
        const statusRes = await client.docAi.getStatus(startRes.job_id);
        finalStatus = statusRes.status;
      }

      const totalMs = Date.now() - docStart;
      let blockCount = 0;
      let sampleSnippet = '';
      if (finalStatus === 'completed' || finalStatus === 'partially_completed') {
        const resData = await client.docAi.getResults(startRes.job_id, { format: 'json' });
        const blocks = resData?.documents?.[0]?.pages?.[0]?.blocks || [];
        blockCount = blocks.length;
        sampleSnippet = blocks
          .slice(0, 3)
          .map((b) => (b.text || '').replace(/\s+/g, ' ').trim())
          .join(' | ')
          .slice(0, 140);
        anySuccess = true;
      }
      console.log(
        `[Sarvam] docAi total | finalStatus=${finalStatus} | totalLatency=${totalMs}ms (${totalMs < 8000 ? '<8s' : '>8s'}) | blocks=${blockCount} | snippet=${sanitize(sampleSnippet)}`
      );
    } catch (err) {
      const totalMs = Date.now() - docStart;
      console.log(
        `[Sarvam] docAi.parse | status=${err?.statusCode ?? 'ERR'} | latency=${totalMs}ms | detail=${sanitize(err?.message || String(err)).replace(/\s+/g, ' ').slice(0, 160)}`
      );
    }

    // 4b. V2 Chat Completions with OpenAI-compatible image_url part (gemma4 / glm5.3-flash)
    const imgBase64 = fs.readFileSync(samplePath.full).toString('base64');
    for (const v2Model of ['gemma4', 'glm5.3-flash']) {
      const t0 = Date.now();
      try {
        const { data, rawResponse } = await client.chat.completionsV2({
          model: v2Model,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: 'Read the document title and person name in one short line.' },
                { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${imgBase64}` } },
              ],
            },
          ],
          max_tokens: 128,
          temperature: 0,
        }).withRawResponse();
        const latencyMs = Date.now() - t0;
        const reply = (data?.choices?.[0]?.message?.content || '').trim().replace(/\s+/g, ' ');
        anySuccess = true;
        console.log(
          `[Sarvam] chat.completionsV2 (/v2/chat/completions) | model=${v2Model} | status=${rawResponse.status} | latency=${latencyMs}ms | reply=${sanitize(reply).slice(0, 100)}`
        );
      } catch (err) {
        const latencyMs = Date.now() - t0;
        console.log(
          `[Sarvam] chat.completionsV2 (/v2/chat/completions) | model=${v2Model} | status=${err?.statusCode ?? 'ERR'} | latency=${latencyMs}ms | detail=${sanitize(err?.message || String(err)).replace(/\s+/g, ' ').slice(0, 160)}`
        );
      }
    }
  } else {
    console.log('[Sarvam] No fixture image found in test-fixtures/ for docAi / V2 vision check.');
  }

  return { anySuccess };
}

async function main() {
  console.log('=== Provider Verification Probe (zero secrets printed) ===');
  const g1 = await probeGeminiKey('GEMINI_API_KEY', (process.env.GEMINI_API_KEY || '').trim());
  const g2 = await probeGeminiKey('GEMINI_API_KEY_2', (process.env.GEMINI_API_KEY_2 || '').trim());
  const sarvam = await probeSarvam();

  const geminiWorking = [...g1, ...g2].filter((r) => r.ok);
  console.log('=== Summary ===');
  console.log(`Gemini working calls: ${geminiWorking.length}/${g1.length + g2.length}`);
  console.log(`Sarvam anySuccess: ${sarvam.anySuccess}`);

  if (!sarvam.anySuccess) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('Fatal probe error:', sanitize(err instanceof Error ? err.message : String(err)));
  process.exitCode = 1;
});
