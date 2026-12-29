import { signedIn } from '@/lib/api';
import type { User } from '@/lib/auth';
import { AppError } from '@/lib/errors';
import { readFailure, sendTools } from '@/lib/failures';
import * as P from '@/lib/proposals';
import type { Sections } from '@/lib/sections';

// Two calls to Claude may take almost two minutes each.
export const maxDuration = 240;

type Act = (u: User, id: string, base: number, b: Record<string, unknown>) => Promise<object | void>;
const object = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : undefined);
const appUrl = () => (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');

/** Every action names the version it started from (`base`). The rules themselves are in lib/proposals.ts. */
const ACTIONS: Record<string, Act> = {
  edit: (u, id, base, b) => P.saveEdit(u.id, id, base, { intake: object(b.intake), sections: object(b.sections) as Partial<Sections> | undefined }),
  draft: (u, id, base) => P.generateDraft(u.id, id, base),
  rewrite: (u, id, base, b) => P.regenerateSection(u.id, id, base, String(b.section), String(b.instruction ?? '')),
  suggestion: (u, id, base, b) => P.decideSuggestion(u.id, id, base, String(b.suggestion), b.use === true),
  confirm: (u, id, base, b) => P.confirmFlag(u.id, id, base, String(b.flag)),
  submit: (u, id, base) => P.submitProposal(u.id, id, base),
  approve: (u, id, base, b) => P.approveProposal(u.id, id, base, readFailure(b.simulate, ['approval']) ? () => { throw new Error('simulated failure'); } : undefined),
  'request-changes': (u, id, base, b) => P.requestChanges(u.id, id, base, String(b.note ?? '')),
  send: (u, id, base, b) => P.sendProposal(u.id, id, base, sendTools(readFailure(b.simulate, ['document', 'email', 'timeout', 'log']))),
  resolve: (u, id, base, b) => {
    if (typeof b.found !== 'boolean') throw new AppError(422, 'Say if you found the email or not.', 'bad_input');
    return P.resolveDelivery(u.id, id, base, b.found);
  },
  'copy-link': async (u, id, base) => ({ link: `${appUrl()}/p/${(await P.copyLink(u.id, id, base)).token}` }),
};

export const POST = signedIn(async ({ user, body, params }) => {
  const act = Object.hasOwn(ACTIONS, params.action) ? ACTIONS[params.action] : null;
  if (!act) throw new AppError(404, 'This action does not exist.', 'not_found');
  return act(user, params.id, body.base as number, body);
});
