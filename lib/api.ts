import { NextResponse, type NextRequest } from 'next/server';
import { requireUser, SESSION_COOKIE, type User } from './auth';
import { AppError, isDbDown, newErrorId } from './errors';

type Body = Record<string, unknown>;
type Work = (x: { req: NextRequest; user: User; body: Body; params: Record<string, string> }) => Promise<Response | object | void>;

/** Every answer that is not a success has the same shape: { error: { message, code } }. */
export function problem(e: unknown): NextResponse {
  if (e instanceof AppError) return NextResponse.json({ error: { ...e.extra, message: e.message, code: e.code } }, { status: e.status });
  const id = newErrorId();
  // The details go to the server log under the id. The person sees only the id.
  console.error(JSON.stringify({ at: 'api', id, message: (e as Error)?.message, code: (e as { code?: string })?.code }));
  return isDbDown(e)
    ? NextResponse.json({ error: { message: `The database cannot be reached, so your last action was not confirmed. Error ${id}.`, code: 'db_down' } }, { status: 503 })
    : NextResponse.json({ error: { message: `Something went wrong, so your last action was not confirmed. Error ${id}.`, code: 'unexpected' } }, { status: 500 });
}

/** Another website must not be able to use the signed-in person's cookie. */
export function sameSite(req: NextRequest) {
  const origin = req.headers.get('origin');
  if (!origin) return;
  let host = '';
  try { host = new URL(origin).host; } catch { /* "null" and broken values are refused below */ }
  if (host !== req.headers.get('host')) throw new AppError(403, 'This request came from another website.', 'other_site');
}

export async function readBody(req: NextRequest): Promise<Body> {
  let body: unknown;
  try { body = await req.json(); } catch { throw new AppError(400, 'The request could not be read.', 'bad_input'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AppError(400, 'The request could not be read.', 'bad_input');
  return body as Body;
}

/** Who you are is checked here, on every request. What you may do is checked again inside lib/proposals.ts. */
export const signedIn = (work: Work, json = true) => async (req: NextRequest, ctx: { params: Promise<Record<string, string>> }) => {
  try {
    if (req.method !== 'GET') sameSite(req);
    const user = await requireUser(req.cookies.get(SESSION_COOKIE)?.value);
    const out = await work({ req, user, body: json && req.method !== 'GET' ? await readBody(req) : {}, params: await ctx.params });
    return out instanceof Response ? out : NextResponse.json(out ?? { ok: true });
  } catch (e) { return problem(e); }
};

export const pdfResponse = (pdf: Buffer, name: string) => new Response(new Uint8Array(pdf), {
  headers: { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="${name.replace(/[^\w.-]/g, '_')}"`, 'cache-control': 'private, no-store' },
});
