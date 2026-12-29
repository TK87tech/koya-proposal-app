import { NextResponse, type NextRequest } from 'next/server';
import { problem, sameSite } from '@/lib/api';
import { cookieOptions, SESSION_COOKIE, signOut } from '@/lib/auth';

export async function POST(req: NextRequest) {
  try {
    sameSite(req);
    await signOut(req.cookies.get(SESSION_COOKIE)?.value);
    const res = NextResponse.json({ ok: true });
    res.cookies.set(SESSION_COOKIE, '', { ...cookieOptions(), maxAge: 0 });
    return res;
  } catch (e) { return problem(e); }
}
