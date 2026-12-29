import { afterEach, describe, expect, it } from 'vitest';
import { q } from '../../lib/db';
import { SendRefused, type Email, type Sender } from '../../lib/email';
import * as P from '../../lib/proposals';
import { approved, confirmAll, ids, now, pdf, refused, submitted, useDatabase } from './help';

const db = useDatabase('sending_test');
afterEach(() => db.up());
const outbox = async (id: string) => q<{ recipient: string; body: string }>('select o.recipient, o.body from simulated_outbox o join deliveries d on d.reference = o.reference where d.proposal_id = $1', [id]);
const delivery = async (id: string) => (await P.getProposal(id)).deliveries[0];
const counter = (act: (e: Email) => Promise<{ id: string }> = async () => ({ id: 'ok' })) => { const got: Email[] = []; const send: Sender = async (e) => { got.push(e); return act(e); }; return { send, got }; };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('one email', () => {
  it('two sends at the same moment: one delivery, one email', async () => {
    for (let n = 0; n < 5; n++) {
      const id = await approved(), v = await now(id);
      const r = await Promise.allSettled([P.sendProposal(ids.sales, id, v, { makePdf: pdf }), P.sendProposal(ids.sales2, id, v, { makePdf: pdf })]);
      expect(await outbox(id)).toHaveLength(1); expect((await P.getProposal(id)).deliveries).toHaveLength(1); expect((await delivery(id)).status).toBe('sent');
      for (const x of r) if (x.status === 'rejected') expect(x.reason.code).toBe('sending');
      expect(r.filter((x) => x.status === 'fulfilled' && !x.value.already)).toHaveLength(1);
    }
  });
  it('ten at once, while the email is slow: one email', async () => {
    const id = await approved(), v = await now(id), s = counter(async () => { await wait(300); return { id: 'ok' }; });
    await Promise.allSettled(Array.from({ length: 10 }, () => P.sendProposal(ids.sales, id, v, { makePdf: pdf, send: s.send }))); expect(s.got).toHaveLength(1);
  });
  it('sending again after success does not send twice', async () => {
    const id = await approved(), v = await now(id), a = await P.sendProposal(ids.sales, id, v, { makePdf: pdf }), b = await P.sendProposal(ids.sales, id, v, { makePdf: pdf });
    expect(a.already).toBe(false); expect(b).toEqual({ ...a, already: true }); expect(await outbox(id)).toHaveLength(1);
  });
  it('not approved, not sent', async () => { const id = await submitted(), s = counter(); expect((await refused(P.sendProposal(ids.sales, id, 2, { makePdf: pdf, send: s.send }))).code).toBe('not_approved'); expect(s.got).toEqual([]); });
  it('goes to the approved address, with the reference and the stored document', async () => {
    const id = await approved(), s = counter(); await P.sendProposal(ids.sales, id, 2, { makePdf: pdf, send: s.send });
    const d = await delivery(id), [{ pdf: bytes }] = await q<{ pdf: Buffer }>('select pdf from deliveries where id = $1', [d.id]);
    expect(s.got[0]).toMatchObject({ to: 'test@example.com', subject: 'Proposal for Obi Foods', reference: d.reference, pdfSha256: d.pdf_sha256 }); expect(s.got[0].body).toContain(d.reference); expect(bytes.equals(s.got[0].pdf)).toBe(true);
  });
  it('the daily email limit holds', async () => {
    const list = [await approved(), await approved(), await approved()]; const [{ n }] = await q<{ n: number }>("select count(*)::int as n from events where type = 'send_started'"); process.env.DAILY_EMAIL_LIMIT = String(n + 1);
    const r = await Promise.allSettled(list.map((id) => P.sendProposal(ids.sales, id, 2, { makePdf: pdf }))); expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
  });
});

describe('when something fails', () => {
  it('document fails: nothing sent, retry works', async () => {
    const id = await approved(), s = counter(), e = await refused(P.sendProposal(ids.sales, id, 2, { makePdf: async () => { throw new Error('font missing'); }, send: s.send }));
    expect(e.code).toBe('pdf_failed'); expect(s.got).toEqual([]); expect(await delivery(id)).toMatchObject({ status: 'failed', link_active: false });
    await P.sendProposal(ids.sales, id, 2, { makePdf: pdf, send: s.send }); expect(s.got).toHaveLength(1);
  });
  it('email refused: link off, retry uses the same record and every attempt is kept', async () => {
    const id = await approved(), no = counter(async () => { throw new SendRefused('address rejected'); }), yes = counter();
    expect((await refused(P.sendProposal(ids.sales, id, 2, { makePdf: pdf, send: no.send }))).code).toBe('send_failed'); const d = await delivery(id); expect(d).toMatchObject({ status: 'failed', link_active: false });
    expect((await refused(P.readByLink(d.public_token))).status).toBe(404);
    await P.sendProposal(ids.sales, id, 2, { makePdf: pdf, send: yes.send }); expect((await P.getProposal(id)).deliveries).toHaveLength(1);
    expect((await q('select attempt, outcome from delivery_attempts where delivery_id = $1 order by attempt', [d.id]))).toEqual([{ attempt: 1, outcome: 'failed' }, { attempt: 2, outcome: 'sent' }]);
  });
  it('timeout after the provider accepts: uncertain, never sent again by itself', async () => {
    const id = await approved(), s = counter(async () => { await wait(400); return { id: 'late' }; });
    expect((await refused(P.sendProposal(ids.sales, id, 2, { makePdf: pdf, send: s.send, timeoutMs: 50 }))).code).toBe('send_uncertain');
    expect((await refused(P.sendProposal(ids.sales, id, 2, { makePdf: pdf, send: s.send }))).code).toBe('send_uncertain'); expect(s.got).toHaveLength(1); expect(await delivery(id)).toMatchObject({ status: 'uncertain', link_active: true });
    await P.resolveDelivery(ids.sales, id, 2, true); expect((await P.sendProposal(ids.sales, id, 2, { makePdf: pdf, send: s.send })).already).toBe(true); expect(s.got).toHaveLength(1);
    expect((await refused(P.resolveDelivery(ids.sales, id, 2, false))).code).toBe('nothing_to_resolve');
  });
  it('not found in the Sent folder: a person may send again', async () => {
    const id = await approved(), bad = counter(async () => { throw new Error('connection reset'); }), ok = counter();
    await refused(P.sendProposal(ids.sales, id, 2, { makePdf: pdf, send: bad.send })); await P.resolveDelivery(ids.sales, id, 2, false);
    await P.sendProposal(ids.sales, id, 2, { makePdf: pdf, send: ok.send }); expect(ok.got).toHaveLength(1);
  });
  it('stuck for more than 2 minutes: uncertain, no new email', async () => {
    const id = await approved(), s = counter(); await P.sendProposal(ids.sales, id, 2, { makePdf: pdf });
    await q("update deliveries set status = 'sending', updated_at = now() - interval '119 seconds' where proposal_id = $1", [id]); expect((await refused(P.sendProposal(ids.sales, id, 2, { makePdf: pdf, send: s.send }))).code).toBe('sending');
    await q("update deliveries set updated_at = now() - interval '121 seconds' where proposal_id = $1", [id]); expect((await refused(P.sendProposal(ids.sales, id, 2, { makePdf: pdf, send: s.send }))).code).toBe('send_uncertain');
    expect((await delivery(id)).status).toBe('uncertain'); expect(s.got).toEqual([]);
  });
  it('an old attempt that wakes up after being closed does not send', async () => {
    const id = await approved(), s = counter();
    await refused(P.sendProposal(ids.sales, id, 2, { send: s.send, makePdf: async (p) => { await q("update deliveries set status = 'uncertain' where proposal_id = $1", [id]); return pdf(p); } })); expect(s.got).toEqual([]);
    expect((await delivery(id)).status).toBe('uncertain');
  });
});

describe('database really disconnected', () => {
  it('lost before sending: no email', async () => {
    const id = await approved(), s = counter(), e = await refused(P.sendProposal(ids.sales, id, 2, { send: s.send, makePdf: async (p) => { await db.down(); return pdf(p); } }));
    expect(e.message).toMatch(/no email was sent/); expect(s.got).toEqual([]);
  });
  it('lost after sending: says it left but was not saved, and no second email after recovery', async () => {
    const id = await approved(), s = counter(async () => { await db.down(); return { id: 'accepted' }; }), e = await refused(P.sendProposal(ids.sales, id, 2, { makePdf: pdf, send: s.send }));
    expect(e.code).toBe('sent_not_logged'); expect(e.message).toMatch(/The email went out.*Reference KT-\d+-V2/); await db.up();
    const d = await delivery(id); expect(d.status).toBe('sending'); expect((await P.readByLink(d.public_token)).company_name).toBe('Obi Foods');
    await refused(P.sendProposal(ids.sales, id, 2, { makePdf: pdf, send: s.send })); expect(s.got).toHaveLength(1);
  });
});

describe('client link', () => {
  it('shows the approved version even with a newer draft, and nothing private', async () => {
    const id = await approved({ supporting_name: 'PRIVATE-FILE', supporting_material: 'PRIVATE-REMARK zebra.' }), before = (await P.getProposal(id)).current.sections.scope; await P.sendProposal(ids.sales, id, 2, { makePdf: pdf });
    await P.saveEdit(ids.sales, id, 2, { sections: { scope: 'A newer draft.' } }); const c = await P.readByLink((await delivery(id)).public_token);
    expect(c.sections.scope).toBe(before); expect(JSON.stringify(c)).not.toMatch(/10,000|10000|private|test@example/i);
    expect(Object.keys(c).sort()).toEqual(['client_name', 'company_name', 'fee', 'prepared', 'ref', 'salesperson_name', 'sections', 'simulated', 'timeline', 'version']);
  });
  it('made-up links do not work', async () => { for (const t of ['', 'x', "' or true --"]) expect((await refused(P.readByLink(t))).status).toBe(404); });
  it('a link copied by hand stays on when a later try fails', async () => {
    const id = await approved(), no = counter(async () => { throw new SendRefused('no'); }); expect((await refused(P.copyLink(ids.sales, id, 2))).code).toBe('no_link');
    await refused(P.sendProposal(ids.sales, id, 2, { makePdf: pdf, send: no.send })); const { token } = await P.copyLink(ids.sales, id, 2);
    await refused(P.sendProposal(ids.sales, id, 2, { makePdf: pdf, send: no.send })); expect((await P.readByLink(token)).company_name).toBe('Obi Foods');
  });
  it('a new approved version gets its own email, the central log shows the status', async () => {
    const id = await approved(); await P.sendProposal(ids.sales, id, 2, { makePdf: pdf }); await P.saveEdit(ids.sales, id, 2, { intake: { client_email: 'new@example.com' } });
    await confirmAll(ids.sales, id); await P.submitProposal(ids.sales, id, 3); await P.approveProposal(ids.boss, id, 3); await P.sendProposal(ids.sales, id, 3, { makePdf: pdf });
    expect((await outbox(id)).map((o) => o.recipient)).toEqual(['test@example.com', 'new@example.com']); expect((await P.listProposals()).find((p) => p.id === id)).toMatchObject({ status: 'approved', delivery: 'sent', company_name: 'Obi Foods', author: 'sales' });
  });
});
