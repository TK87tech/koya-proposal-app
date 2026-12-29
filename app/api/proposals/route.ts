import { signedIn } from '@/lib/api';
import { createProposal } from '@/lib/proposals';

export const POST = signedIn(({ user, body }) => createProposal(user.id, body.intake));
