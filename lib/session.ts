import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { requireUser, SESSION_COOKIE, type User } from './auth';
import { AppError } from './errors';

/** Every team page calls this first. Someone signed out is sent to the sign-in page. */
export async function pageUser(path = '/'): Promise<User> {
  try { return await requireUser((await cookies()).get(SESSION_COOKIE)?.value); } catch (e) {
    if (e instanceof AppError && e.status === 401) redirect(`/sign-in?next=${encodeURIComponent(path)}`);
    throw e;
  }
}
/** For the frame around the pages. It cannot know the address, so the page itself sends a signed-out person to sign in. */
export async function frameUser(): Promise<User | null> {
  try { return await requireUser((await cookies()).get(SESSION_COOKIE)?.value); } catch (e) { if (e instanceof AppError && e.status === 401) return null; throw e; }
}
/** Only a path inside this app, never another website. */
export const safePath = (v: unknown) => (typeof v === 'string' && /^\/(?![/\\])[\w\-/?=&#.]*$/.test(v) ? v : '/');
export const simulatedWriter = () => (process.env.AI_MODE || 'fake') !== 'live';
export const simulatedEmail = () => (process.env.EMAIL_MODE || 'simulated') === 'simulated';
