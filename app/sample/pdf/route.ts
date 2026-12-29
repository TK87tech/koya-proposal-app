import { makePdf } from '@/lib/pdf';
import { SAMPLE, SAMPLE_LABEL } from '@/lib/sample';

// Made once, when the app is built, so opening it costs nothing.
export const dynamic = 'force-static';

export async function GET() {
  return new Response(new Uint8Array(await makePdf(SAMPLE, false, SAMPLE_LABEL)), {
    headers: { 'content-type': 'application/pdf', 'content-disposition': 'inline; filename="koya-sample-proposal.pdf"' },
  });
}
