import type { ClientProposal } from '@/lib/proposals';
import { SECTION_TITLES, type SectionKey } from '@/lib/sections';
import { showDate } from '@/lib/text';
import { Brand } from './Brand';
import { Prose, TermBlock } from './Prose';

/** The proposal as a client sees it. The client page and the public sample share it, so they always look the same. */
export function ProposalPaper({ p, pdf }: { p: ClientProposal; pdf?: string }) {
  const part = (k: SectionKey) => <section><h2>{SECTION_TITLES[k]}</h2><Prose text={p.sections[k]} /></section>;
  return (
    <article className="paper">
      <header><Brand /><h1>Proposal for {p.company_name}</h1><p className="muted">Prepared for {p.client_name}<br />Prepared by {p.salesperson_name}<br />{showDate(p.prepared)}</p>{pdf && <a className="button" href={pdf} target="_blank" rel="noreferrer">Download PDF</a>}</header>
      {part('introduction')}{part('scope')}{part('approach')}{part('deliverables')}
      <section><h2>Timeline</h2><TermBlock t={p.timeline} /></section>
      <section><h2>Pricing</h2><TermBlock t={p.fee} /></section>
      {part('next_steps')}
      <p>Warm regards,<br /><strong>{p.salesperson_name}</strong><br />Koya Talent</p>
      <footer className="muted">{p.ref}, version {p.version}</footer>
    </article>
  );
}
