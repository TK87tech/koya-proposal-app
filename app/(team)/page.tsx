import type { Metadata } from 'next';
import Link from 'next/link';
import { Status } from '@/components/Status';
import { listProposals } from '@/lib/proposals';
import { pageUser } from '@/lib/session';
import { showDate } from '@/lib/text';

export const metadata: Metadata = { title: 'Proposals' };
const VIEWS = [['', 'All'], ['draft', 'In progress'], ['submitted', 'Waiting for approval'], ['approved', 'Approved'], ['sent', 'Sent'], ['trouble', 'Email problem']] as const;

export default async function List({ searchParams }: { searchParams: Promise<{ show?: string; q?: string }> }) {
  await pageUser();
  const { show = '', q = '' } = await searchParams, all = await listProposals();
  type Item = (typeof all)[number];
  const inView = (p: Item, v: string) => v === '' || (v === 'draft' ? p.status === 'draft' || p.status === 'changes_requested' : v === 'sent' ? p.delivery === 'sent' : v === 'trouble' ? p.delivery === 'failed' || p.delivery === 'uncertain' || !!p.open_reference : p.status === v);
  const find = String(q).trim().toLowerCase();
  const rows = all.filter((p) => inView(p, show) && (!find || `${p.ref} ${p.company_name} ${p.client_name} ${p.author}`.toLowerCase().includes(find)));
  return (
    <>
      <div className="head"><div><h1>Proposals</h1><p className="muted">Every proposal, its current status and its delivery.</p></div><Link className="button main" href="/new">New proposal</Link></div>
      <div className="filters">
        <nav aria-label="Filter">{VIEWS.map(([v, label]) => <Link key={v} href={v ? `/?show=${v}` : '/'} aria-current={show === v ? 'page' : undefined}>{label} <b>{all.filter((p) => inView(p, v)).length}</b></Link>)}</nav>
        <form role="search">{show && <input type="hidden" name="show" value={show} />}<input name="q" type="search" defaultValue={q} placeholder="Company, client or reference" aria-label="Search proposals" /><button>Search</button></form>
      </div>
      {rows.length ? (
        <table className="log">
          <thead><tr><th>Company</th><th>Status</th><th>Email</th><th>Created by</th><th>Last change</th></tr></thead>
          <tbody>{rows.map((p) => (
            <tr key={p.id}>
              <td data-l="Company"><Link href={`/proposals/${p.id}`}>{p.company_name || 'No company yet'}</Link><small>{p.ref}{p.client_name && `, ${p.client_name}`}</small></td>
              <td data-l="Status"><Status value={p.status} /></td>
              <td data-l="Email"><span>{p.delivery ? <Status value={p.delivery} simulated={p.simulated} /> : !p.open_reference && <span className="muted">Not sent yet</span>}{p.open_status && <><Status value={p.open_status} /><small>Earlier email {p.open_reference}</small></>}</span></td>
              <td data-l="Created by">{p.author}</td>
              <td data-l="Last change">{showDate(p.updated_at, true)}<small>Version {p.current_version}</small></td>
            </tr>))}</tbody>
        </table>
      ) : <div className="empty"><h2>{all.length ? 'Nothing matches' : 'No proposals yet'}</h2><p>{all.length ? 'Try another filter or a shorter search.' : 'Start with what was agreed on a discovery call.'}</p><Link className="button" href={all.length ? '/' : '/new'}>{all.length ? 'Show all proposals' : 'Write the first proposal'}</Link></div>}
    </>
  );
}
