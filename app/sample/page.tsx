import type { Metadata } from 'next';
import { ProposalPaper } from '@/components/ProposalPaper';
import { SAMPLE, SAMPLE_LABEL } from '@/lib/sample';

export const metadata: Metadata = { title: 'Sample proposal' };

/** Open to everyone. It must never read the database, so it works even when the database is down. */
export default function SamplePage() {
  return (
    <main className="client">
      <p className="sim" role="note"><strong>{SAMPLE_LABEL}.</strong> It shows what a client receives.</p>
      <ProposalPaper p={SAMPLE} pdf="/sample/pdf" />
    </main>
  );
}
