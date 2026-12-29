import { Brand } from '@/components/Brand';
import Link from 'next/link';
export default function NotFound() {
  return <main className="lone"><Brand /><h1>This page does not exist</h1><p>The link may be incomplete, or it was switched off. If you are a client, ask your contact at Koya Talent for a new link.</p><p><Link href="/">Go to the proposals</Link></p></main>;
}
