import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { q, tx, type Q } from './db';
import { AppError } from './errors';

/**
 * Two demo accounts. Names, emails and passwords come from environment variables.
 * The password is never stored. The role is read from the database on every request, never from the browser.
 */
export type Role = 'salesperson' | 'approver';
export interface User { id: string; email: string; name: string; role: Role }

export const SESSION_COOKIE = 'koya_session';
const HOURS = 12;
/** httpOnly: scripts in the page cannot read it. sameSite: other websites cannot use it to post. */
export const cookieOptions = () => ({ httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: HOURS * 3600 }) as const;

const TRIES = 5, TRIES_PER_ADDRESS = 20, MINUTES = 15;

function secret(): string {
  const s = process.env.SESSION_SECRET ?? '';
  if (s.length < 32) throw new AppError(503, 'Sign-in is not set up. SESSION_SECRET must have at least 32 characters.', 'auth_setup');
  return s;
}
/** The database keeps only this fingerprint, so a leaked table cannot be used to sign in. */
const fingerprint = (kind: string, value: string) => createHmac('sha256', secret()).update(`${kind}:${value}`).digest('hex');

interface Account { email: string; name: string; password: string; role: Role }
function accounts(): Account[] {
  const read = (key: string, role: Role): Account => ({ role, email: (process.env[`${key}_EMAIL`] ?? '').trim().toLowerCase(), name: (process.env[`${key}_NAME`] ?? '').trim(), password: process.env[`${key}_PASSWORD`] ?? '' });
  const all = [read('DEMO_SALES', 'salesperson'), read('DEMO_APPROVER', 'approver')];
  if (all.some((a) => !a.email || !a.name || a.password.length < 12) || all[0].email === all[1].email)
    throw new AppError(503, 'Sign-in is not set up. Both demo accounts need a name, a different email and a password of at least 12 characters.', 'auth_setup');
  return all;
}

const digest = (s: string) => createHash('sha256').update(s).digest();
const samePassword = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

export async function signIn(email: string, password: string, address: string): Promise<{ token: string; user: User }> {
  const mail = String(email).trim().toLowerCase();
  const list = accounts();
  const one = fingerprint('login', `${address}|${mail}`), any = fingerprint('address', address);
  // Each try is counted before the password is checked, so many tries at the same moment cannot slip past the limit.
  await q('insert into login_failures (key) values ($1), ($2)', [one, any]);
  const [n] = await q<{ one: number; any: number }>(
    `select count(*) filter (where key = $1)::int as one, count(*) filter (where key = $2)::int as any
     from login_failures where key in ($1, $2) and at > now() - make_interval(mins => $3)`, [one, any, MINUTES]);
  if (n.one > TRIES || n.any > TRIES_PER_ADDRESS) throw new AppError(429, `Too many tries. Wait ${MINUTES} minutes and try again.`, 'too_many_tries');

  const account = list.find((a) => a.email === mail);
  const ok = samePassword(String(password), account?.password ?? randomBytes(16).toString('hex'));
  if (!account || !ok) throw new AppError(401, 'The email or password is not correct.', 'bad_login');

  const token = randomBytes(32).toString('base64url');
  const user = await tx(async (c) => {
    // The role is set once. After that the database decides, so a change there is not undone at the next sign-in.
    const [u] = await q<User>(`insert into users (email, name, role) values ($1, $2, $3)
      on conflict (email) do update set name = excluded.name returning id, email, name, role`, [account.email, account.name, account.role], c);
    await q('delete from sessions where expires_at < now()', [], c);
    await q('delete from login_failures where key = $1 or at < now() - interval \'1 day\'', [one], c);
    // This try was correct, so it does not count for the address either. Wrong tries by others stay counted.
    await q('delete from login_failures where ctid = (select ctid from login_failures where key = $1 order by at desc limit 1)', [any], c);
    await q('insert into sessions (token_hash, user_id, expires_at) values ($1, $2, now() + make_interval(hours => $3))', [fingerprint('session', token), u.id, HOURS], c);
    return u;
  });
  return { token, user };
}

export async function signOut(token: string | undefined): Promise<void> {
  if (token) await q('delete from sessions where token_hash = $1', [fingerprint('session', token)]);
}

/** The signed-in person, read fresh from the database. */
export async function requireUser(token: string | undefined): Promise<User> {
  const [u] = token ? await q<User>('select u.id, u.email, u.name, u.role from sessions s join users u on u.id = s.user_id where s.token_hash = $1 and s.expires_at > now()', [fingerprint('session', token)]) : [];
  if (!u) throw new AppError(401, 'Please sign in.', 'signed_out');
  return u;
}

/** Used inside a transaction, so the role is the one that is true at that moment. */
export async function loadUser(id: string, c: Q): Promise<User> {
  const [u] = await q<User>('select id, email, name, role from users where id = $1', [id], c);
  if (!u) throw new AppError(401, 'Please sign in.', 'signed_out');
  return u;
}
export function mustBeApprover(u: User): void {
  if (u.role !== 'approver') throw new AppError(403, 'Only an approver can do this.', 'not_approver');
}
