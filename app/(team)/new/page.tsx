import type { Metadata } from 'next';
import { IntakeForm } from '@/components/IntakeForm';
import { failureTestsOn } from '@/lib/failures';
import { localDay } from '@/lib/intake';
import { pageUser, simulatedWriter } from '@/lib/session';

export const metadata: Metadata = { title: 'New proposal' };
export default async function New() {
  const user = await pageUser('/new');
  return <div className="narrow"><div className="head"><div><h1>New proposal</h1><p className="muted">Enter what was agreed on the call. You can save with gaps, and the app will tell you what is missing.</p>{user.role === 'approver' && <p>Another approver must approve proposals that you create.</p>}</div></div><IntakeForm today={localDay(new Date())} me={user.role === 'salesperson' ? user.name : ''} example={simulatedWriter() || failureTestsOn()} /></div>;
}
