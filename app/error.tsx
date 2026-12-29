'use client';
import { Brand } from '@/components/Brand';
export default function ErrorPage({ error }: { error: Error & { digest?: string } }) {
  return (
    <main className="lone"><Brand /><h1>This page could not be loaded</h1>
      <p>The database may be out of reach for a moment. Everything that was saved before is still there.</p>
      <p>Wait a minute, then try again.{error.digest ? ` If it happens again, give this number to the person who runs the app: ${error.digest}.` : ''}</p>
      <p><button className="main" onClick={() => location.reload()}>Try again</button></p>
    </main>
  );
}
