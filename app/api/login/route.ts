import { NextResponse, type NextRequest } from 'next/server';
import { problem, readBody, sameSite } from '@/lib/api';
import { cookieOptions, SESSION_COOKIE, signIn } from '@/lib/auth';

export async function POST(req: NextRequest) {
  try {
    sameSite(req);
    const { email, password } = await readBody(req);
    // Vercel sets this header itself, so a visitor cannot choose it. On this computer it is empty.
    const address = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'local';
    const { token } = await signIn(String(email ?? '').slice(0, 200), String(password ?? '').slice(0, 200), address);
    const res = NextResponse.json({ ok: true });
    res.cookies.set(SESSION_COOKIE, token, cookieOptions());
    return res;
  } catch (e) { return problem(e); }
}
