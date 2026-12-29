import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { IntakeForm } from '@/components/IntakeForm';
import { AppError } from '@/lib/errors';
import { localDay } from '@/lib/intake';
import { getProposal } from '@/lib/proposals';
import { pageUser } from '@/lib/session';

export const metadata: Metadata = { title: 'Edit the answers' };
export default async function Answers({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params; await pageUser(`/proposals/${id}/answers`);
  const p = await getProposal(id).catch((e) => { if (e instanceof AppError && e.status === 404) notFound(); throw e; });
  return <div className="narrow"><div className="head"><div><p className="muted">{p.ref}, version {p.current_version}</p><h1>Edit the answers</h1><p className="muted">The draft text is not rewritten. The checks compare it with the new answers.</p></div></div><IntakeForm initial={p.current.intake} edit={{ id, ref: p.ref, base: p.current_version, approved: p.status === 'approved' }} today={localDay(new Date())} me="" /></div>;
}
