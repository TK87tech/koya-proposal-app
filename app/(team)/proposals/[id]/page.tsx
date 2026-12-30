import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Workspace, type View } from '@/components/Workspace';
import { AppError } from '@/lib/errors';
import { failureTestsOn } from '@/lib/failures';
import { getProposal, isTest } from '@/lib/proposals';
import { pageUser, simulatedEmail, simulatedWriter } from '@/lib/session';
import { feeTerm, timelineTerm } from '@/lib/terms';
import { showDate } from '@/lib/text';

export const metadata: Metadata = { title: 'Proposal' };
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<{ draft?: string }> }) {
  const { id } = await params, me = await pageUser(`/proposals/${id}`);
  const p = await getProposal(id).catch((e) => { if (e instanceof AppError && e.status === 404) notFound(); throw e; });
  const i = p.current.intake;
  // The client's secret link is not part of the page. It is only given out, and logged, by "Copy link".
  const deliveries = p.deliveries.map((d) => ({ version: d.version, status: d.status, detail: d.detail, reference: d.reference, recipient: d.recipient, at: showDate(d.updated_at, true), document: !!d.pdf_sha256, linkOn: d.link_active, simulated: d.simulated, test: isTest(d.detail) }));
  const view: View = {
    id, ref: p.ref, status: p.status, version: p.current_version, author: p.author, lastEditor: p.last_editor,
    me: { role: me.role, isAuthor: p.created_by === me.id, isLastEditor: p.current.created_by === me.id },
    company: i.company_name, client: i.client_name, recipient: i.client_email, salesperson: i.salesperson_name, call: i.date_of_call ? showDate(`${i.date_of_call}T12:00:00Z`) : '',
    asked: { scope: i.project_scope, exclusions: i.exclusions ?? '', services: i.recommended_services, needs: i.client_needs_summary, goals: i.goals_and_objectives, material: i.supporting_material, materialName: i.supporting_name, budget: i.private_budget },
    fee: feeTerm(i), timeline: timelineTerm(i), sections: p.current.sections, simulatedDraft: !!p.current.ai.simulated,
    gaps: p.review.gaps, flags: p.review.flags, ready: p.review.ready, quotes: p.quotes.filter((x) => x.verified).map((x) => ({ section: x.section, quote: x.quote })), draftLost: (await searchParams)?.draft === 'unknown', deliveries, suggestions: p.suggestions,
    events: p.events.map((e) => ({ ...e, created_at: undefined, at: showDate(e.created_at, true) })),
    decisions: p.approvals.map((a) => ({ version: a.version, decision: a.decision, note: a.note, name: a.name, at: showDate(a.created_at, true) })),
    failureTests: failureTestsOn(), simulatedWriter: simulatedWriter(), simulatedEmail: simulatedEmail(),
  };
  return <Workspace v={view} />;
}
