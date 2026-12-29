import type { Metadata } from 'next';
import Link from 'next/link';
import { listOutbox } from '@/lib/email';
import { pageUser, simulatedEmail } from '@/lib/session';
import { showDate } from '@/lib/text';

export const metadata: Metadata = { title: 'Simulated outbox' };
/** Makes the client link clickable. Everything else stays plain text. */
const withLinks = (body: string) => body.split(/(https?:\/\/\S+)/).map((x, n) => (n % 2 ? <a key={n} href={x} target="_blank" rel="noreferrer">{x}</a> : x));

export default async function Outbox() {
  await pageUser('/outbox');
  const mails = simulatedEmail() ? await listOutbox() : [];
  return (
    <>
      <div className="head"><div><h1>Simulated outbox</h1><p className="muted">This stands in for the Sent folder. These emails were saved here and never reached anyone.</p></div></div>
      {mails.length ? mails.map((m) => (
        <article className="card mail" key={m.id} id={m.reference}>
          <dl><dt>Reference</dt><dd>{m.proposal_id ? <Link href={`/proposals/${m.proposal_id}`}>{m.reference}</Link> : m.reference}</dd><dt>To</dt><dd>{m.recipient}</dd><dt>Subject</dt><dd><strong>{m.subject}</strong></dd><dt>Saved</dt><dd>{showDate(m.created_at, true)}</dd><dt>Attachment</dt><dd>{m.proposal_id ? <a href={`/api/proposals/${m.proposal_id}/pdf?version=${m.reference.split('-V')[1]}`} target="_blank" rel="noreferrer">{m.reference}.pdf</a> : 'PDF'}</dd></dl>
          <p className="lines">{withLinks(m.body)}</p>
        </article>)) : <div className="empty"><h2>No emails yet</h2><p>Send an approved proposal and its email appears here.</p></div>}
    </>
  );
}
