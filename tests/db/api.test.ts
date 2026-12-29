import { NextRequest } from 'next/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as ACT } from '../../app/api/proposals/[id]/[action]/route';
import { GET as PDF } from '../../app/api/proposals/[id]/pdf/route';
import { GET as CURRENT } from '../../app/api/proposals/[id]/route';
import { POST as CREATE } from '../../app/api/proposals/route';
import { POST as EXTRACT } from '../../app/api/extract/route';
import { POST as LOGIN } from '../../app/api/login/route';
import { POST as LOGOUT } from '../../app/api/logout/route';
import { GET as CLIENT_PDF } from '../../app/p/[token]/pdf/route';
import { q } from '../../lib/db';
import * as P from '../../lib/proposals';
import { approved, confirmAll, ids, INTAKE, now, submitted, useDatabase } from './help';

const db = useDatabase('api_test');
const cookie = { sales: '', boss: '' };
const HOST = 'localhost:3000';
interface Out { status: number; error?: { code: string; message: string; [k: string]: unknown }; [k: string]: unknown }
const ask = (url: string, body: unknown, who = '', headers: Record<string, string> = {}) => new NextRequest(`http://${HOST}${url}`, { method: 'POST', body: body instanceof FormData ? body : typeof body === 'string' ? body : JSON.stringify(body), headers: { host: HOST, ...(who ? { cookie: `koya_session=${who}` } : {}), ...headers } });
const read = async (r: Response): Promise<Out> => ({ status: r.status, ...(await r.json()) });
const act = async (who: string, id: string, action: string, body: object, headers = {}) => read(await ACT(ask(`/api/proposals/${id}/${action}`, body, who, headers), { params: Promise.resolve({ id, action }) }));
const none = { params: Promise.resolve({}) };

beforeAll(async () => {
  Object.assign(process.env, { SESSION_SECRET: 's'.repeat(40), DEMO_SALES_NAME: 'sales', DEMO_SALES_EMAIL: 'sales@example.com', DEMO_SALES_PASSWORD: 'a-long-password-1', DEMO_APPROVER_NAME: 'boss', DEMO_APPROVER_EMAIL: 'boss@example.com', DEMO_APPROVER_PASSWORD: 'a-long-password-2' });
  for (const [k, n] of [['sales', 1], ['boss', 2]] as const) { const r = await LOGIN(ask('/api/login', { email: `${k}@example.com`, password: `a-long-password-${n}` })); cookie[k] = r.cookies.get('koya_session')!.value; expect(r.headers.get('set-cookie')).toMatch(/HttpOnly/i); }
});
beforeEach(() => { process.env.ALLOW_FAILURE_TESTS = 'false'; });
afterEach(() => db.up());

describe('direct requests, without the screens', () => {
  it('signed out: every action is refused', async () => {
    const id = await submitted();
    for (const a of ['edit', 'draft', 'rewrite', 'suggestion', 'confirm', 'submit', 'approve', 'request-changes', 'send', 'resolve', 'copy-link']) for (const who of ['', 'made-up']) expect(await act(who, id, a, { base: 2 }), a).toMatchObject({ status: 401, error: { code: 'signed_out' } });
    expect((await CREATE(ask('/api/proposals', { intake: INTAKE }), none)).status).toBe(401); expect((await EXTRACT(ask('/api/extract', new FormData()), none)).status).toBe(401);
    expect((await PDF(new NextRequest(`http://${HOST}/x`), { params: Promise.resolve({ id }) })).status).toBe(401); expect((await P.getProposal(id)).status).toBe('submitted');
  });
  it('approve: a salesperson and the author are refused, an approver is allowed', async () => {
    const id = await submitted(); expect(await act(cookie.sales, id, 'approve', { base: 2 })).toMatchObject({ status: 403, error: { code: 'not_approver' } });
    const own = await submitted(ids.boss); expect(await act(cookie.boss, own, 'approve', { base: 2 })).toMatchObject({ status: 403, error: { code: 'own_proposal' } });
    expect((await act(cookie.boss, id, 'approve', { base: 2 })).status).toBe(200); expect((await P.getProposal(id)).status).toBe('approved');
  });
  it('a role or user sent by the browser is ignored', async () => { const id = await submitted(); expect((await act(cookie.sales, id, 'approve', { base: 2, role: 'approver', user: ids.boss })).status).toBe(403); });
  it('the whole way: create, draft, confirm, submit, approve, send', async () => {
    const made = await read(await CREATE(ask('/api/proposals', { intake: INTAKE }, cookie.sales), none)), id = made.id as string; expect(made.status).toBe(200);
    expect(await act(cookie.sales, id, 'draft', { base: 1 })).toMatchObject({ saved: 'version', version: 2 });
    for (const f of (await P.getProposal(id)).review.flags) expect((await act(cookie.sales, id, 'confirm', { base: 2, flag: f.id })).status).toBe(200);
    expect((await act(cookie.sales, id, 'submit', { base: 2 })).status).toBe(200); expect((await act(cookie.boss, id, 'approve', { base: 2 })).status).toBe(200);
    expect(await act(cookie.sales, id, 'send', { base: 2 })).toMatchObject({ status: 'sent', already: false }); expect(await act(cookie.sales, id, 'send', { base: 2 })).toMatchObject({ already: true });
    const { link } = await act(cookie.sales, id, 'copy-link', { base: 2 }), token = String(link).split('/p/')[1], pdf = await CLIENT_PDF(new NextRequest(`http://${HOST}/p/x/pdf`), { params: Promise.resolve({ token }) });
    expect(pdf.headers.get('content-type')).toBe('application/pdf'); const [d] = await q<{ pdf: Buffer }>('select pdf from deliveries where proposal_id = $1', [id]); expect(Buffer.from(await pdf.arrayBuffer()).equals(d.pdf)).toBe(true); expect(d.pdf.subarray(0, 5).toString()).toBe('%PDF-');
  });
  it('a stale save is refused with the current text, so the screen can compare', async () => { const id = await submitted(); await act(cookie.sales, id, 'edit', { base: 2, sections: { scope: 'First.' } }); expect(await act(cookie.boss, id, 'edit', { base: 2, sections: { scope: 'Second.' } })).toMatchObject({ status: 409, error: { code: 'stale', current_version: 3, sections: { scope: 'First.' } } }); });
  it('another website, broken requests and unknown actions are refused', async () => {
    const id = await submitted(); for (const origin of ['https://evil.example', 'null', 'http://localhost:3000.evil.example']) expect((await act(cookie.boss, id, 'approve', { base: 2 }, { origin })).status, origin).toBe(403);
    for (const a of ['constructor', '__proto__', 'delete', 'toString']) expect((await act(cookie.boss, id, a, { base: 2 })).status).toBe(404); for (const b of ['', '[]', 'null', '{']) expect((await CREATE(ask('/api/proposals', b, cookie.sales), none)).status).toBe(400);
    expect(await act(cookie.boss, id, 'approve', {})).toMatchObject({ status: 409 }); expect((await P.getProposal(id)).status).toBe('submitted');
  });
  it('signing out ends the session on the server', async () => { const r = await LOGIN(ask('/api/login', { email: 'sales@example.com', password: 'a-long-password-1' })), t = r.cookies.get('koya_session')!.value; await LOGOUT(ask('/api/logout', {}, t)); expect((await CREATE(ask('/api/proposals', { intake: INTAKE }, t), none)).status).toBe(401); });
  it('the screen may reload only when signed in and the database answers', async () => {
    const id = await submitted(), can = async (who: string) => (await CURRENT(new NextRequest(`http://${HOST}/x`, { headers: { cookie: `koya_session=${who}` } }), { params: Promise.resolve({ id }) })).status;
    expect(await can(cookie.sales)).toBe(200); expect(await can('gone')).toBe(401); await db.down(); expect(await can(cookie.sales)).toBe(503);
  });
  it('database down: a clear answer without technical details', async () => { const id = await submitted(); await db.down(); const r = await act(cookie.sales, id, 'edit', { base: 2, sections: { scope: 'x' } }); expect(r).toMatchObject({ status: 503, error: { code: 'db_down' } }); expect(r.error!.message).toMatch(/^The database cannot be reached.*E-[0-9A-F]{6}\.$/); });
});

describe('failures on purpose', () => {
  it('switched off: refused, and nothing happens', async () => { const id = await approved(); expect(await act(cookie.sales, id, 'send', { base: 2, simulate: 'email' })).toMatchObject({ status: 403, error: { code: 'failure_tests_off' } }); expect((await P.getProposal(id)).deliveries).toEqual([]); });
  const on = () => { process.env.ALLOW_FAILURE_TESTS = 'true'; };
  const last = async (id: string) => (await P.getProposal(id)).events[0];
  const mails = (id: string) => q('select 1 from simulated_outbox o join deliveries d on d.reference = o.reference where d.proposal_id = $1', [id]);
  it('document: nothing sent, logged, then it works', async () => {
    on(); const id = await approved(); expect(await act(cookie.sales, id, 'send', { base: 2, simulate: 'document' })).toMatchObject({ status: 502, error: { code: 'pdf_failed' } }); expect(await mails(id)).toHaveLength(0); expect(await last(id)).toMatchObject({ ok: false, type: 'send_failed' }); expect((await last(id)).message).toMatch(/simulated failure/);
    expect((await act(cookie.sales, id, 'send', { base: 2 })).status).toBe('sent'); expect(await mails(id)).toHaveLength(1);
  });
  it('approval: not approved, logged, then it works', async () => {
    on(); const id = await submitted(); expect(await act(cookie.boss, id, 'approve', { base: 2, simulate: 'approval' })).toMatchObject({ status: 500, error: { code: 'approval_failed' } }); const p = await P.getProposal(id); expect(p.status).toBe('submitted'); expect(p.approvals).toEqual([]); expect(p.events[0]).toMatchObject({ type: 'approval_failed', ok: false });
    expect((await act(cookie.boss, id, 'approve', { base: 2 })).status).toBe(200);
  });
  it('approval: the test does not let a salesperson past the role check', async () => { on(); expect((await act(cookie.sales, await submitted(), 'approve', { base: 2, simulate: 'approval' })).status).toBe(403); });
  it('email refused: nothing sent, logged, then it works', async () => { on(); const id = await approved(); expect(await act(cookie.sales, id, 'send', { base: 2, simulate: 'email' })).toMatchObject({ status: 502, error: { code: 'send_failed' } }); expect(await mails(id)).toHaveLength(0); expect(await last(id)).toMatchObject({ ok: false }); expect((await act(cookie.sales, id, 'send', { base: 2 })).status).toBe('sent'); });
  it('no answer: uncertain, the email is in the outbox, no second email', async () => { on(); const id = await approved(); expect(await act(cookie.sales, id, 'send', { base: 2, simulate: 'timeout' })).toMatchObject({ status: 409, error: { code: 'send_uncertain' } }); expect(await mails(id)).toHaveLength(1); await act(cookie.sales, id, 'send', { base: 2 }); expect(await mails(id)).toHaveLength(1); expect((await act(cookie.sales, id, 'resolve', { base: 2, found: true })).status).toBe(200); const [d] = (await P.getProposal(id)).deliveries; expect(d.status).toBe('sent');
    // Confirmed by hand, but still only a simulated email. Both screens must say so.
    expect(d.simulated).toBe(true); expect((await P.listProposals()).find((p) => p.id === id)!.simulated).toBe(true); });
  it('log: says it went out but was not saved, asks for a check after 2 minutes, no second email', async () => {
    on(); const id = await approved(), r = await act(cookie.sales, id, 'send', { base: 2, simulate: 'log' }); expect(r).toMatchObject({ status: 500, error: { code: 'sent_not_logged' } }); expect(r.error!.message).toMatch(/went out.*KT-\d+-V2/); expect(await mails(id)).toHaveLength(1);
    await act(cookie.sales, id, 'send', { base: 2 }); expect(await mails(id)).toHaveLength(1); expect((await P.getProposal(id)).deliveries[0].status).toBe('sending');
    await q("update deliveries set updated_at = now() - interval '121 seconds' where proposal_id = $1", [id]); expect((await P.getProposal(id)).deliveries[0].status).toBe('uncertain'); expect((await P.listProposals()).find((p) => p.id === id)!.delivery).toBe('uncertain');
  });
  it('unknown or misplaced failures are refused', async () => { on(); const id = await approved(); for (const simulate of ['x', 'approval', {}]) expect((await act(cookie.sales, id, 'send', { base: 2, simulate })).status).toBe(400); });
});

describe('labels', () => {
  it('a rewritten section does not remove the simulated mark, the real approval count stays', async () => { const id = await submitted(); await P.regenerateSection(ids.sales, id, 2, 'scope'); const p = await P.getProposal(id); expect(p.current.ai.simulated).toBe(true); expect(p.status).toBe('draft'); await confirmAll(ids.sales, id); expect(await now(id)).toBe(3); });
});
