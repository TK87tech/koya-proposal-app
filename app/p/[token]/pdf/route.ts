import type { NextRequest } from 'next/server';
import { pdfResponse, problem } from '@/lib/api';
import { pdfByLink } from '@/lib/proposals';

/** The client's copy: the same bytes that were attached to the email. */
export async function GET(_: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  try { const d = await pdfByLink((await ctx.params).token); return pdfResponse(d.pdf, `${d.reference}.pdf`); } catch (e) { return problem(e); }
}
