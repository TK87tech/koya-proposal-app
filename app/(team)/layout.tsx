import Link from 'next/link';
import type { ReactNode } from 'react';
import { Mark } from '@/components/Brand';
import { Nav } from '@/components/Nav';
import { SignOut } from '@/components/SignOut';
import { frameUser, simulatedEmail, simulatedWriter } from '@/lib/session';

export const dynamic = 'force-dynamic';

export default async function TeamLayout({ children }: { children: ReactNode }) {
  const user = await frameUser(), writer = simulatedWriter(), email = simulatedEmail();
  if (!user) return children;
  return (
    <>
      <a className="skip" href="#content">Skip to the content</a>
      <div className="shell">
        <header className="side">
          <Link href="/" className="brand"><Mark />Koya Talent</Link>
          <Nav outbox={email} />
          <div className="me"><span className="face" aria-hidden="true">{user.name.split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase()}</span><span><strong>{user.name}</strong> {user.role === 'approver' ? 'Approver' : 'Salesperson'}</span><SignOut /></div>
        </header>
        <div>
          {(writer || email) && <p className="sim" role="note"><strong>Simulated mode.</strong> {writer && 'Drafts are arranged by fixed rules, not written by Claude. '}{email && 'Emails are saved in the simulated outbox and never leave this app.'}</p>}
          <main id="content">{children}</main>
        </div>
      </div>
    </>
  );
}
