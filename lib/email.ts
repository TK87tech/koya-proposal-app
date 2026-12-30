import nodemailer from 'nodemailer';
import { q } from './db';
import { AppError } from './errors';
import { STILL_OPEN } from './terms';
import type { ClientProposal } from './proposals';

/** Two senders: the simulated one saves the email in the database and nothing leaves, the Gmail one really sends. */
export interface Email { reference: string; to: string; subject: string; body: string; pdf: Buffer; pdfSha256: string }
export type Sender = (e: Email) => Promise<{ id: string }>;

/** The provider clearly said no, so nothing was sent and a retry is safe. Any other error means "we do not know". */
export class SendRefused extends Error {}

/** Addresses that are reserved for examples and tests. Real email must never go there. */
export const isMadeUp = (address: string) => /(?:^|\.)(?:example\.(?:com|org|net)|example|test|invalid|localhost)$/.test(address.normalize('NFKC').toLowerCase().trim().replace(/\.+$/, '').split('@').at(-1)!);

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

/** Port 465 is encrypted from the start. lib/proposals.ts waits 60 seconds in all, then calls the result uncertain. */
const GMAIL = { host: 'smtp.gmail.com', port: 465, secure: true, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 };
/** What the mail library says about a failure. Only these fields are used, because the full text can contain addresses. */
interface MailError { code?: string; responseCode?: number }

/**
 * Sends with Gmail, in two steps, so that a refusal and "we do not know" are never mixed up:
 * 1. Connect and sign in. If this fails, no email was handed over, so it is a clear failure.
 * 2. Send. Only a clear "no" from Gmail counts as refused. A timeout or a lost connection is uncertain.
 * `server` is for tests only.
 */
export function gmailSender(server: Partial<typeof GMAIL> & { startWithinMs?: number } = {}): Sender {
  const user = process.env.GMAIL_USER?.trim(), pass = process.env.GMAIL_APP_PASSWORD?.replace(/\s/g, '');
  if (!user || !pass) throw new AppError(503, 'Sending with Gmail is not set up: GMAIL_USER or GMAIL_APP_PASSWORD is missing. Nothing was sent.', 'email_not_ready');
  const { startWithinMs = 30_000, ...connection } = { ...GMAIL, ...server };
  return async (e) => {
    const started = Date.now();
    const mail = nodemailer.createTransport({ ...connection, auth: { user, pass }, disableFileAccess: true, disableUrlAccess: true });
    const note = (step: string, x: unknown) => { const { code, responseCode } = x as MailError; console.error(JSON.stringify({ at: 'gmail', step, reference: e.reference, code, responseCode })); return { code, responseCode }; };
    try {
      try { await mail.verify(); } catch (x) {
        const { code } = note('sign_in', x);
        throw new SendRefused(code === 'EAUTH' ? 'Gmail did not accept the account or its app password' : `Gmail could not be reached (${code ?? 'no connection'})`);
      }
      // The person may already have been told that the result is unknown, so nothing may start late.
      if (Date.now() - started > startWithinMs) throw new SendRefused('Gmail took too long to answer');
      try {
        const sent = await mail.sendMail({
          from: { name: 'Koya Talent', address: user }, to: { name: '', address: e.to }, subject: e.subject, text: e.body,
          headers: { 'X-Koya-Reference': e.reference },
          attachments: [{ filename: `${e.reference}.pdf`, content: e.pdf, contentType: 'application/pdf' }],
        });
        return { id: sent.messageId };
      } catch (x) {
        const { code, responseCode } = note('send', x);
        const no = !!responseCode && responseCode >= 400;
        if (no && code === 'EAUTH') throw new SendRefused('Gmail did not accept the account or its app password');
        if (no && code === 'EENVELOPE') throw new SendRefused(`Gmail refused the address or the sender (${responseCode})`);
        if (no && code === 'EMESSAGE') throw new SendRefused(`Gmail refused the message (${responseCode})`);
        throw new Error(`Gmail gave no clear answer (${code ?? 'unknown'})`);
      }
    } finally { mail.close(); }
  };
}

export function currentSender(): Sender {
  const mode = process.env.EMAIL_MODE || 'simulated';
  if (mode === 'simulated') return simulatedSender;
  if (mode === 'gmail') return gmailSender();
  throw new AppError(500, 'EMAIL_MODE must be "simulated" or "gmail".', 'email_mode');
}
