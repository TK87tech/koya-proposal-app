'use client';
import { useState } from 'react';
import { post } from './post';

export function SignOut() {
  const [failed, setFailed] = useState(false);
  return <button className="quiet" onClick={async () => { const r = await post('/api/logout', {}); if (r.error) setFailed(true); else location.assign('/sign-in'); }}>{failed ? 'Not signed out, try again' : 'Sign out'}</button>;
}
