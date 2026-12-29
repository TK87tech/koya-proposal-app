import { beforeEach, describe, expect, it } from 'vitest';
import { cookieOptions, requireUser, signIn, signOut } from '../../lib/auth';
import { q } from '../../lib/db';
import { refused, useDatabase } from './help';

useDatabase('auth_test');
const SALES = 'sales-pass-123456', BOSS = 'boss-pass-1234567';
beforeEach(async () => {
  Object.assign(process.env, { SESSION_SECRET: 's'.repeat(40), DEMO_SALES_NAME: 'Sam', DEMO_SALES_EMAIL: 'Sam@Example.com', DEMO_SALES_PASSWORD: SALES, DEMO_APPROVER_NAME: 'Bea', DEMO_APPROVER_EMAIL: 'bea@example.com', DEMO_APPROVER_PASSWORD: BOSS });
  await q('delete from login_failures');
});

describe('sign in', () => {
  it('both accounts get their own role', async () => {
    const a = await signIn(' SAM@example.com ', SALES, 'ip1'), b = await signIn('bea@example.com', BOSS, 'ip1');
    expect([(await requireUser(a.token)).role, (await requireUser(b.token)).role]).toEqual(['salesperson', 'approver']);
  });
  it('wrong password, unknown email and the other account\'s password look the same', async () => {
    const all = [await refused(signIn('sam@example.com', 'wrong', 'ip2')), await refused(signIn('nobody@example.com', SALES, 'ip2')), await refused(signIn('sam@example.com', BOSS, 'ip2')), await refused(signIn('sam@example.com', '', 'ip2'))];
    expect(new Set(all.map((e) => `${e.status} ${e.message}`)).size).toBe(1); expect(all[0].status).toBe(401);
  });
  it('stops after 5 wrong tries, even with 12 at the same moment and then the right password', async () => {
    const r = await Promise.all(Array.from({ length: 12 }, () => refused(signIn('sam@example.com', 'wrong', 'ip3'))));
    expect(r.filter((e) => e.status === 401).length).toBeLessThanOrEqual(5);
    expect((await refused(signIn('sam@example.com', SALES, 'ip3'))).status).toBe(429);
    await signIn('sam@example.com', SALES, 'another-address');
  });
  it('correct sign-ins never lock an office that shares one address', async () => { for (let n = 0; n < 25; n++) await signIn('sam@example.com', SALES, 'office'); });
  it('wrong tries with many different emails still lock the address, and one correct sign-in does not clear them', async () => {
    for (let n = 0; n < 19; n++) await refused(signIn(`x${n}@example.com`, 'wrong', 'attack')); await signIn('sam@example.com', SALES, 'attack');
    expect((await refused(signIn('y@example.com', 'wrong', 'attack'))).status).toBe(401); expect((await refused(signIn('z@example.com', 'wrong', 'attack'))).status).toBe(429);
  });
  for (const [name, change] of [['blank password', { DEMO_SALES_PASSWORD: '' }], ['short password', { DEMO_SALES_PASSWORD: 'short' }], ['same email twice', { DEMO_APPROVER_EMAIL: 'sam@example.com' }], ['short secret', { SESSION_SECRET: 'abc' }]] as const)
    it(`refuses to run with a ${name}`, async () => { Object.assign(process.env, change); expect((await refused(signIn('sam@example.com', '', 'ip4'))).code).toBe('auth_setup'); });
});

describe('session', () => {
  it('the role is read from the database each time', async () => {
    const { token, user } = await signIn('bea@example.com', BOSS, 'ip5');
    await q("update users set role = 'salesperson' where id = $1", [user.id]);
    expect((await requireUser(token)).role).toBe('salesperson');
    expect((await signIn('bea@example.com', BOSS, 'ip5')).user.role).toBe('salesperson');
    await q("update users set role = 'approver' where id = $1", [user.id]);
  });
  it('no cookie, a made-up cookie, an expired session and a signed-out session are refused', async () => {
    const { token } = await signIn('sam@example.com', SALES, 'ip6'), other = await signIn('sam@example.com', SALES, 'ip6');
    await signOut(token);
    await q("update sessions set expires_at = now() - interval '1 second'");
    for (const t of [undefined, '', 'made-up', token, other.token]) expect((await refused(requireUser(t))).status).toBe(401);
  });
  it('the database never holds the cookie or a password', async () => {
    const { token } = await signIn('sam@example.com', SALES, 'ip7');
    const all = JSON.stringify([await q('select * from sessions'), await q('select * from users'), await q('select * from login_failures')]);
    for (const s of [token, SALES, BOSS, 'ip7']) expect(all).not.toContain(s);
  });
  it('cookie is httpOnly, and secure in production', () => {
    expect(cookieOptions()).toMatchObject({ httpOnly: true, sameSite: 'lax' });
    const old = process.env.NODE_ENV; Object.assign(process.env, { NODE_ENV: 'production' }); expect(cookieOptions().secure).toBe(true); Object.assign(process.env, { NODE_ENV: old });
  });
});
