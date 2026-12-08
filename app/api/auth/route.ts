import { NextRequest, NextResponse } from 'next/server';
import {
  PIN_COOKIE_NAME,
  computePinToken,
  getConfiguredPin,
  isPinEnabled,
  isRequestAuthorized,
  verifyPinInput,
} from '@/lib/pin-auth';

export async function GET(req: NextRequest) {
  return NextResponse.json({
    pinRequired: isPinEnabled(),
    unlocked: isRequestAuthorized(req),
  });
}

export async function POST(req: NextRequest) {
  if (!isPinEnabled()) {
    return NextResponse.json({ unlocked: true, pinRequired: false });
  }

  let body: { pin?: unknown };
  try {
    body = (await req.json()) as { pin?: unknown };
  } catch {
    return NextResponse.json({ error: 'সঠিক পিন প্রদান করুন।' }, { status: 400 });
  }

  const candidate = typeof body.pin === 'string' ? body.pin : '';
  if (!verifyPinInput(candidate)) {
    return NextResponse.json({ error: 'পিন নম্বর সঠিক নয়।' }, { status: 401 });
  }

  const token = computePinToken(getConfiguredPin());
  const res = NextResponse.json({ unlocked: true, pinRequired: true });
  res.cookies.set(PIN_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 24 * 7,
  });
  return res;
}
