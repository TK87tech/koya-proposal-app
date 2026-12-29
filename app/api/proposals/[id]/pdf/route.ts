import { pdfResponse, signedIn } from '@/lib/api';
import { makePdf } from '@/lib/pdf';
import { deliveredPdf, previewProposal } from '@/lib/proposals';

/** ?version=2 gives the exact document that was sent. Without it, a preview of the current version. */
export const GET = signedIn(async ({ req, params }) => {
  const version = req.nextUrl.searchParams.get('version');
  if (version) { const d = await deliveredPdf(params.id, Number(version)); return pdfResponse(d.pdf, `${d.reference}.pdf`); }
  const { proposal, approved } = await previewProposal(params.id);
  return pdfResponse(await makePdf(proposal, !approved), `${proposal.ref}-V${proposal.version}${approved ? '' : '-draft'}.pdf`);
});
