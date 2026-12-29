'use client';
import { useState, type FormEvent } from 'react';
import { post, type Failed } from '@/components/post';
import { Problem } from '@/components/Problem';

export function SignIn({ next }: { next: string }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<Failed | null>(null);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setError(null);
    const r = await post('/api/login', Object.fromEntries(new FormData(e.currentTarget)));
    if (r.error) { setError(r.error); setBusy(false); } else location.assign(next);
  }
  return (
    <form onSubmit={submit} className="stack" method="post">
      <label className="field"><span>Email</span><input name="email" type="email" autoComplete="username" required /></label>
      <label className="field"><span>Password</span><input name="password" type="password" autoComplete="current-password" required /></label>
      {error && <Problem error={error} />}
      <button className="main" disabled={busy}>{busy ? 'Signing in' : 'Sign in'}</button>
    </form>
  );
}
