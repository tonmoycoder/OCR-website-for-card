import crypto from 'node:crypto';
import type { NextRequest } from 'next/server';

export const PIN_COOKIE_NAME = 'bd_docscan_pin_session';

export function getConfiguredPin(): string {
  return (process.env.APP_ACCESS_PIN ?? '').trim();
}

export function isPinEnabled(): boolean {
  return getConfiguredPin().length > 0;
}

export function computePinToken(pin: string): string {
  const secret = process.env.GEMINI_API_KEY?.trim() || 'bd-docscan-local-secret';
  return crypto.createHmac('sha256', secret).update(`pin:${pin}`).digest('hex');
}

export function verifyPinInput(candidate: string): boolean {
  const expected = getConfiguredPin();
  if (!expected) return true;
  const a = Buffer.from(candidate.trim(), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function isRequestAuthorized(req: NextRequest): boolean {
  const expected = getConfiguredPin();
  if (!expected) return true;
  const token = req.cookies.get(PIN_COOKIE_NAME)?.value ?? '';
  if (!token) return false;
  const expectedToken = computePinToken(expected);
  const a = Buffer.from(token, 'utf8');
  const b = Buffer.from(expectedToken, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
