export interface GeminiRestRequestOptions {
  apiKey: string;
  model: string;
  contents: unknown[];
  generationConfig?: Record<string, unknown>;
  systemInstruction?: unknown;
  timeoutMs?: number;
}

export interface GeminiRestResponse {
  ok: boolean;
  status: number;
  text: string;
  rawJson?: unknown;
  errorMessage?: string;
  latencyMs: number;
}

const GEMINI_REST_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

/**
 * Collects unique trimmed Gemini API keys in priority order:
 * 1. GEMINI_API_KEYS (comma-separated)
 * 2. GEMINI_API_KEY
 * 3. GEMINI_API_KEY_1 .. GEMINI_API_KEY_10
 */
export function collectGeminiApiKeys(): string[] {
  const seen = new Set<string>();
  const keys: string[] = [];

  const pushKey = (raw: string | undefined) => {
    const trimmed = (raw ?? '').trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      keys.push(trimmed);
    }
  };

  for (const part of (process.env.GEMINI_API_KEYS ?? '').split(',')) {
    pushKey(part);
  }

  pushKey(process.env.GEMINI_API_KEY);

  for (let i = 1; i <= 10; i += 1) {
    pushKey(process.env[`GEMINI_API_KEY_${i}`]);
  }

  return keys;
}

/**
 * Scrubs all configured API keys and common credential/query-key patterns from error/debug text.
 */
export function redactSecrets(text: string, ...extraSecrets: Array<string | undefined>): string {
  let out = String(text ?? '');
  if (!out) return '';

  const candidates = new Set<string>(collectGeminiApiKeys());
  const envKeys = [
    process.env.SARVAM_API_KEY,
    process.env.GOOGLE_CLOUD_VISION_API_KEY,
    process.env.OPENROUTER_API_KEY,
    process.env.OCR_SPACE_API_KEY,
    process.env.FALLBACK_API_KEY,
  ];
  for (const val of [...envKeys, ...extraSecrets]) {
    const trimmed = (val ?? '').trim();
    if (trimmed.length >= 6) {
      candidates.add(trimmed);
    }
  }

  for (const secret of candidates) {
    if (secret.length >= 6) {
      out = out.split(secret).join('[REDACTED]');
      const encoded = encodeURIComponent(secret);
      if (encoded !== secret && encoded.length >= 6) {
        out = out.split(encoded).join('[REDACTED]');
      }
    }
  }

  return out
    .replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._\-+=]+/gi, '$1[REDACTED]')
    .replace(/\bAIza[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]')
    .replace(/\bAQ\.[A-Za-z0-9._-]{6,}/g, '[REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]')
    .replace(/\bsk_[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]');
}

function redactSecret(text: string, secret: string): string {
  return redactSecrets(text, secret);
}

function extractCandidateText(rawJson: unknown): string {
  if (!rawJson || typeof rawJson !== 'object') return '';
  const candidates = (rawJson as { candidates?: unknown[] }).candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return '';

  const first = candidates[0] as {
    content?: {
      parts?: Array<{ text?: unknown; thought?: unknown }>;
    };
  };
  const parts = first?.content?.parts;
  if (!Array.isArray(parts)) return '';

  const nonThoughtTexts: string[] = [];
  const allTexts: string[] = [];
  for (const part of parts) {
    if (typeof part?.text === 'string' && part.text.length > 0) {
      allTexts.push(part.text);
      if (part.thought !== true) {
        nonThoughtTexts.push(part.text);
      }
    }
  }

  return (nonThoughtTexts.length > 0 ? nonThoughtTexts : allTexts).join('').trim();
}

function extractRestErrorMessage(rawJson: unknown, fallbackText: string): string {
  if (rawJson && typeof rawJson === 'object') {
    const errObj = (rawJson as { error?: { message?: unknown; status?: unknown } }).error;
    if (errObj && typeof errObj.message === 'string' && errObj.message.trim()) {
      return errObj.message.trim();
    }
  }
  return fallbackText.replace(/\s+/g, ' ').trim().slice(0, 300);
}

/**
 * Calls Google Gemini v1beta generateContent natively over HTTPS with `x-goog-api-key`.
 * Keys are never placed in URLs or error strings.
 */
export async function callGeminiNativeRest(
  options: GeminiRestRequestOptions
): Promise<GeminiRestResponse> {
  const {
    apiKey,
    model,
    contents,
    generationConfig,
    systemInstruction,
    timeoutMs = 15_000,
  } = options;

  const t0 = Date.now();
  const controller = new AbortController();
  const clampedTimeout = Math.max(250, timeoutMs);
  const timer = setTimeout(() => {
    controller.abort(new Error(`REQUEST_TIMEOUT_${clampedTimeout}MS`));
  }, clampedTimeout);

  const url = `${GEMINI_REST_BASE}/${encodeURIComponent(model)}:generateContent`;
  const payload: Record<string, unknown> = {
    contents,
  };
  if (generationConfig && Object.keys(generationConfig).length > 0) {
    payload.generationConfig = generationConfig;
  }
  if (systemInstruction !== undefined) {
    payload.systemInstruction = systemInstruction;
  }

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const latencyMs = Date.now() - t0;
    const rawBody = await res.text();
    let rawJson: unknown;
    try {
      rawJson = rawBody ? JSON.parse(rawBody) : undefined;
    } catch {
      rawJson = undefined;
    }

    if (!res.ok) {
      const errorMessage = redactSecret(
        extractRestErrorMessage(rawJson, rawBody || `HTTP ${res.status}`),
        apiKey
      );
      return {
        ok: false,
        status: res.status,
        text: '',
        rawJson,
        errorMessage,
        latencyMs,
      };
    }

    const text = extractCandidateText(rawJson);
    return {
      ok: true,
      status: res.status,
      text,
      rawJson,
      latencyMs,
    };
  } catch (err) {
    const latencyMs = Date.now() - t0;
    const isAbort =
      controller.signal.aborted ||
      (err instanceof Error && err.name === 'AbortError');
    const rawMessage = isAbort
      ? `REQUEST_TIMEOUT_${clampedTimeout}MS`
      : err instanceof Error
        ? err.message
        : String(err);

    return {
      ok: false,
      status: isAbort ? 408 : 0,
      text: '',
      errorMessage: redactSecret(rawMessage, apiKey).slice(0, 300),
      latencyMs,
    };
  } finally {
    clearTimeout(timer);
  }
}
