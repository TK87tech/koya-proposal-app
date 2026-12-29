import { q } from './db';
import { AppError } from './errors';
import { STILL_OPEN } from './terms';
import type { ClientProposal } from './proposals';

/** Only the simulated sender exists. It saves the email in the database and nothing leaves. */
export interface Email { reference: string; to: string; subject: string; body: string; pdf: Buffer; pdfSha256: string }
export type Sender = (e: Email) => Promise<{ id: string }>;

/** The provider clearly said no, so nothing was sent and a retry is safe. Any other error means "we do not know". */
export class SendRefused extends Error {}

const list = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);

/** The brief's email template, but it only mentions what this proposal really contains. */
export function proposalEmail(p: ClientProposal, link: string, reference: string): { subject: string; body: string } {
  const has = (k: keyof ClientProposal['sections']) => !!p.sections[k].trim();
  const inside = [has('scope') && 'project scope', has('approach') && 'recommended approach', has('deliverables') && 'deliverables',
    p.timeline.value !== STILL_OPEN && 'timeline', p.fee.value !== STILL_OPEN && 'pricing details'].filter((x): x is string => !!x);
  const open = [p.timeline.value === STILL_OPEN && 'timeline', p.fee.value === STILL_OPEN && 'price'].filter((x): x is string => !!x);
  return {
    subject: `Proposal for ${p.company_name}`,
    body: [
      `Hi ${p.client_name},`,
      `Thanks again for taking the time to speak with us. Based on our conversation, we have put together a customized proposal for ${p.company_name} for your review.`,
      `You can view the proposal here: ${link}\nA PDF copy is attached.`,
      `This document outlines the ${list(inside)}.${open.length ? ` The ${list(open)} ${open.length > 1 ? 'are' : 'is'} still to be agreed with you.` : ''}`,
      'If you have any questions or would like to make adjustments, feel free to reach out. We are happy to iterate with you.',
      'Looking forward to hearing your thoughts.',
      `Best regards,\n${p.salesperson_name}\nKoya Talent`,
      `Reference: ${reference}`,
    ].join('\n\n'),
  };
}

export const simulatedSender: Sender = async (e) => {
  const [row] = await q<{ id: string }>('insert into simulated_outbox (reference, recipient, subject, body, pdf_sha256) values ($1, $2, $3, $4, $5) returning id', [e.reference, e.to, e.subject, e.body, e.pdfSha256]);
  return { id: `simulated-${row.id}` };
};
export const listOutbox = () => q<{ id: string; reference: string; recipient: string; subject: string; body: string; created_at: Date; proposal_id: string | null }>(
  'select o.id, o.reference, o.recipient, o.subject, o.body, o.created_at, d.proposal_id from simulated_outbox o left join deliveries d on d.reference = o.reference order by o.id desc limit 100');

export function currentSender(): Sender {
  const mode = process.env.EMAIL_MODE || 'simulated';
  if (mode === 'simulated') return simulatedSender;
  if (mode === 'gmail') throw new AppError(503, 'Sending with Gmail is not built yet. Set EMAIL_MODE to simulated.', 'email_not_ready');
  throw new AppError(500, 'EMAIL_MODE must be "simulated" or "gmail".', 'email_mode');
}
