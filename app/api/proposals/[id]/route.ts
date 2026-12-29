import { signedIn } from '@/lib/api';
import { previewProposal } from '@/lib/proposals';

/** The screen asks this before it reloads its data. If the answer is no, it stays as it is, so unsaved text is never lost. */
export const GET = signedIn(async ({ params }) => ({ version: (await previewProposal(params.id)).proposal.version }));
