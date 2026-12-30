import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ProposalPaper } from '@/components/ProposalPaper';
import { AppError } from '@/lib/errors';
import { linkHasPdf, readByLink } from '@/lib/proposals';

export const metadata: Metadata = { title: 'Your proposal' };
export const dynamic = 'force-dynamic';

/** The client's page. No sign-in, and only what the client may see. */
export default async function ClientPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const p = await readByLink(token).catch((e) => { if (e instanceof AppError && e.status === 404) notFound(); throw e; });
  return (
    <main className="client">
      {p.simulated && <p className="sim" role="note"><strong>Test copy.</strong> This text was written in simulated mode and is not a real offer.</p>}
      <ProposalPaper p={p} pdf={await linkHasPdf(token) ? `/p/${token}/pdf` : undefined} />
    </main>
  );
}
