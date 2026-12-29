import type { Metadata } from 'next';
import { Brand } from '@/components/Brand';
import { safePath } from '@/lib/session';
import { SignIn } from './SignIn';

export const metadata: Metadata = { title: 'Sign in' };
export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  return (
    <div className="gate">
      <div className="about">
        <Brand />
        <p>No proposal leaves without a second pair of eyes.</p>
        <ol className="path"><li>Enter what was agreed on the call</li><li>Get a first draft</li><li>Settle anything the checks find</li><li>Another person approves it</li><li>Send it to the client</li></ol>
      </div>
      <main><h1>Sign in</h1><p className="muted">For the sales team and approvers.</p><SignIn next={safePath((await searchParams).next)} /><p className="muted"><a href="/sample">See a made-up sample proposal</a></p></main>
    </div>
  );
}
