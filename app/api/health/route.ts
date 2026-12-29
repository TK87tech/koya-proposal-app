import { q } from '@/lib/db';
import { newErrorId } from '@/lib/errors';

export const dynamic = 'force-dynamic';

/** Vercel calls this once a day (vercel.json). One small query shows that the app, the database and its tables answer. */
export async function GET() {
  const headers = { 'cache-control': 'no-store' };
  try {
    await q('select 1 from users limit 1');
    return Response.json({ status: 'ok' }, { headers });
  } catch (e) {
    // Anyone can open this address, so the reason goes to the server log only.
    console.error(JSON.stringify({ at: 'health', id: newErrorId(), message: (e as Error)?.message }));
    return Response.json({ status: 'unavailable' }, { status: 503, headers });
  }
}
