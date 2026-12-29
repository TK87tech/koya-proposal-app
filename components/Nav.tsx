'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

const ICON = {
  list: <><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4M9 12h6M9 16h6" /></>,
  add: <><circle cx="12" cy="12" r="9" /><path d="M12 8v8M8 12h8" /></>,
  outbox: <><path d="M4 13l2-8h12l2 8v6H4z" /><path d="M4 13h5l1 3h4l1-3h5" /></>,
};
export function Nav({ outbox }: { outbox: boolean }) {
  const path = usePathname();
  const item = (href: string, label: string, icon: keyof typeof ICON, on: boolean) => <Link href={href} aria-current={on ? 'page' : undefined}><svg className="icon" viewBox="0 0 24 24" aria-hidden="true">{ICON[icon]}</svg>{label}</Link>;
  return <nav aria-label="Main">{item('/', 'Proposals', 'list', path === '/' || path.startsWith('/proposals'))}{item('/new', 'New proposal', 'add', path === '/new')}{outbox && item('/outbox', 'Simulated outbox', 'outbox', path === '/outbox')}</nav>;
}
