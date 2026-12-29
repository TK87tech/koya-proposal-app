import { Brand } from '@/components/Brand';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Prose, TermBlock } from '@/components/Prose';
import { AppError } from '@/lib/errors';
import { readByLink } from '@/lib/proposals';
import { SECTION_TITLES, type SectionKey } from '@/lib/sections';
import { showDate } from '@/lib/text';

export const metadata: Metadata = { title: 'Your proposal' };
export const dynamic = 'force-dynamic';

/** The client's page. No sign-in, and only what the client may see. */
export default async function ClientPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const p = await readByLink(token).catch((e) => { if (e instanceof AppError && e.status === 404) notFound(); throw e; });
  const part = (k: SectionKey) => <section><h2>{SECTION_TITLES[k]}</h2><Prose text={p.sections[k]} /></section>;
  return (
    <main className="client">
      {p.simulated && <p className="sim" role="note"><strong>Test copy.</strong> This text was written in simulated mode and is not a real offer.</p>}
      <article className="paper">
        <header><Brand /><h1>Proposal for {p.company_name}</h1><p className="muted">Prepared for {p.client_name}<br />Prepared by {p.salesperson_name}<br />{showDate(p.prepared)}</p><a className="button" href={`/p/${token}/pdf`} target="_blank" rel="noreferrer">Download PDF</a></header>
        {part('introduction')}{part('scope')}{part('approach')}{part('deliverables')}
        <section><h2>Timeline</h2><TermBlock t={p.timeline} /></section>
        <section><h2>Pricing</h2><TermBlock t={p.fee} /></section>
        {part('next_steps')}
        <p>Warm regards,<br /><strong>{p.salesperson_name}</strong><br />Koya Talent</p>
        <footer className="muted">{p.ref}, version {p.version}</footer>
      </article>
    </main>
  );
}
