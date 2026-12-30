import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { extractText, getDocumentProxy } from 'unpdf';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { q } from '../../lib/db';
import { sendTools, type Failure } from '../../lib/failures';
import * as P from '../../lib/proposals';
import { fakeClaude } from '../standin';
import { approved, confirmAll, ids, INTAKE, now, refused, submitted, useDatabase } from './help';

// Astra Review 05, on a real database. Gmail is replaced by a counter: nothing can leave.
const gmail = vi.hoisted(() => ({ calls: 0, who: { id: '', role: 'salesperson', name: 'sales', email: '' } }));
vi.mock('nodemailer', () => ({ default: { createTransport: () => { gmail.calls++; return { verify: async () => { gmail.calls++; return true; }, sendMail: async () => { gmail.calls++; return { messageId: 'real@gmail' }; }, close() {} }; } } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh() {} }), notFound: () => { throw new Error('404'); }, redirect: () => { throw new Error('redirect'); }, usePathname: () => '/' }));
vi.mock('../../lib/session', async (real) => ({ ...await real<object>(), pageUser: async () => gmail.who }));

useDatabase('review06_test');
beforeEach(() => { gmail.calls = 0; vi.stubEnv('ALLOW_FAILURE_TESTS', 'true'); vi.stubEnv('GMAIL_USER', 'a@example.com'); vi.stubEnv('GMAIL_APP_PASSWORD', 'x'); vi.spyOn(console, 'error').mockImplementation(() => {}); vi.spyOn(console, 'log').mockImplementation(() => {}); });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const run = async (id: string, f: Failure | null, v = 2) => P.sendProposal(ids.sales, id, v, sendTools(f));
const mails = (id: string) => q('select 1 from simulated_outbox o join deliveries d on d.reference = o.reference where d.proposal_id = $1', [id]);
const at = async (id: string, v = 2) => (await P.getProposal(id)).deliveries.find((d) => d.version === v)!;
const agree = async (id: string) => { const v = await now(id); await confirmAll(ids.sales, id); await P.submitProposal(ids.sales, id, v); await P.approveProposal(ids.boss, id, v); return v; };
/** The two real pages, as the server draws them. */
const page = async (id: string, search = {}) => { const { default: Page } = await import('../../app/(team)/proposals/[id]/page'); return renderToStaticMarkup(await (Page as unknown as (x: object) => Promise<ReactElement>)({ params: Promise.resolve({ id }), searchParams: Promise.resolve(search) })); };
const list = async (show = '') => { const { default: Page } = await import('../../app/(team)/page'); return renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ show }) })); };

describe('H1: drills never reach a real sender', () => {
  const DRILLS: Failure[] = ['document', 'email', 'timeout', 'log'];
  for (const f of DRILLS) for (const before of [null, 'email'] as const) it(`gmail mode, ${f}${before ? ' after an earlier try' : ''}: zero calls`, async () => {
    const id = await approved({ client_email: 'client@stand-in-only.com' }); vi.stubEnv('EMAIL_MODE', 'gmail'); if (before) await refused(run(id, before));
    await refused(run(id, f)); expect(gmail.calls).toBe(0); expect((await at(id)).status).not.toBe('sent'); expect(await mails(id)).toHaveLength(0);
    if (f === 'log') await q("update deliveries set updated_at = now() - interval '121 seconds' where proposal_id = $1", [id]);
    if (f === 'timeout' || f === 'log') { expect((await at(id)).status).toBe('uncertain'); await P.resolveDelivery(ids.sales, id, 2, false); }
    await run(id, null); expect(gmail.calls).toBe(3); expect((await at(id)).status).toBe('sent');
  });
  it('a drill works even when Gmail is not set up', async () => { const id = await approved(); vi.stubEnv('EMAIL_MODE', 'gmail'); vi.stubEnv('GMAIL_USER', ''); expect((await refused(run(id, 'email'))).code).toBe('send_failed'); });
  it('simulated mode: the document drill fails when a PDF is saved, and a retry reuses that PDF', async () => {
    const id = await approved(); await refused(run(id, 'email')); const sha = (await at(id)).pdf_sha256; expect(sha).toBeTruthy();
    expect((await refused(run(id, 'document'))).code).toBe('pdf_failed'); expect(await mails(id)).toHaveLength(0); await run(id, null); expect((await at(id)).pdf_sha256).toBe(sha); expect(await mails(id)).toHaveLength(1);
  });
});

describe('H2: what is stored and sent', () => {
  it('the saved PDF has the start, the middle and the end', async () => {
    const id = await submitted(); await P.saveEdit(ids.sales, id, 2, { sections: { deliverables: `- ${Array.from({ length: 150 }, (_, n) => `Part${n + 1} of the workflow for the shared inbox.`).join(' ')}` } }); const v = await agree(id); await run(id, null, v);
    const { pdf: b } = await P.deliveredPdf(id, v), { text } = await extractText(await getDocumentProxy(new Uint8Array(b)), { mergePages: true }); for (const n of [1, 75, 150]) expect(text).toContain(`Part${n} `);
  });
  it('an incomplete document is not stored and not sent', async () => {
    const id = await approved(), tools = sendTools(null), { checkPdf, makePdf } = await import('../../lib/pdf') as unknown as { checkPdf: (b: Buffer, p: P.ClientProposal) => Promise<void>; makePdf: (p: P.ClientProposal) => Promise<Buffer> };
    const e = await refused(P.sendProposal(ids.sales, id, 2, { ...tools, makePdf: async (p) => { const b = await makePdf({ ...p, sections: { ...p.sections, scope: 'Half.' } }); await checkPdf(b, p); return b; } }));
    expect(e.code).toBe('pdf_failed'); expect(await mails(id)).toHaveLength(0); expect(await at(id)).toMatchObject({ status: 'failed', pdf_sha256: null });
  });
});

describe('H4: an unresolved email stays visible', () => {
  for (const f of ['timeout', 'log'] as const) it(`after ${f} and an edit: shown everywhere, and the new version waits`, async () => {
    const id = await approved(), ref = (await P.getProposal(id)).ref; await refused(run(id, f)); await P.saveEdit(ids.sales, id, 2, { sections: { scope: 'Changed scope for the inbox.' } }); await agree(id);
    const e = await refused(run(id, null, 3)); expect(e).toMatchObject({ status: 409, code: 'earlier_unresolved' }); expect(e.message).toContain(`${ref}-V2`); expect(await mails(id)).toHaveLength(1);
    if (f === 'log') await q("update deliveries set updated_at = now() - interval '121 seconds' where proposal_id = $1", [id]);
    for (const show of ['', 'trouble']) { const row = (await list(show)).split('<tr').find((x) => x.includes(id)); expect(row, show).toContain('Not known if sent'); expect(row).toContain(`${ref}-V2`); }
    const html = await page(id); expect(html).toContain('I found it'); expect(html).toContain('It is not there'); expect(html).not.toMatch(/<button class="main"[^>]*>Send to client/);
    await P.resolveDelivery(ids.sales, id, 2, true); expect((await at(id)).status).toBe('sent'); expect(await at(id, 3)).toBeUndefined(); expect(await mails(id)).toHaveLength(1);
    expect(await page(id)).toMatch(/Send to client/); expect((await list('trouble'))).not.toContain(id); await run(id, null, 3); expect(await mails(id)).toHaveLength(2);
  });
  it('the answers are also there while the new version is only a draft', async () => { const id = await approved(); await refused(run(id, 'timeout')); await P.saveEdit(ids.sales, id, 2, { sections: { scope: 'Other text.' } }); expect(await page(id)).toContain('It is not there'); });
});

describe('H5: the material is checked again', () => {
  const OLD = 'Orders arrive by fax from the kitchen. The office is blue.', NEW = 'They come through a web form. The office is blue.';
  const setup = async () => { const { id } = await P.createProposal(ids.sales, { ...INTAKE, supporting_material: OLD }); await P.generateDraft(ids.sales, id, 1); await confirmAll(ids.sales, id); return id; };
  const flags = async (id: string) => (await P.getProposal(id)).review.flags.filter((f) => !f.confirmed_by);
  it('replaced: submission waits for a person, the text is not rewritten', async () => {
    const id = await setup(), text = (await P.getProposal(id)).current.sections.approach; expect(text).toContain('by fax'); expect(await flags(id)).toEqual([]);
    await P.saveEdit(ids.sales, id, 2, { intake: { supporting_material: NEW } }); expect((await P.getProposal(id)).current.sections.approach).toBe(text);
    const f = await flags(id); expect(f.some((x) => /by fax/.test(x.message) && /not in the supporting material/.test(x.message))).toBe(true); expect(f.some((x) => x.kind === 'material_changed' && x.message.includes('Recommended approach'))).toBe(true); expect((await refused(P.submitProposal(ids.sales, id, 3))).code).toBe('not_ready');
  });
  it('a confirmation counts only for that material', async () => { const id = await setup(); await P.saveEdit(ids.sales, id, 2, { intake: { supporting_material: NEW } }); await confirmAll(ids.sales, id); expect(await flags(id)).toEqual([]); await P.saveEdit(ids.sales, id, 3, { intake: { supporting_material: `${NEW} Again.` } }); expect((await flags(id)).some((x) => x.kind === 'material_changed')).toBe(true); });
  it('unchanged material stays clean, also after another edit, and a new draft settles it', async () => {
    const id = await setup(); await P.saveEdit(ids.sales, id, 2, { intake: { client_email: 'other@example.com' } }); expect(await flags(id)).toEqual([]);
    await P.saveEdit(ids.sales, id, 3, { intake: { supporting_material: NEW } }); await P.generateDraft(ids.sales, id, 4); expect((await flags(id)).some((x) => x.kind === 'material_changed')).toBe(false);
  });
  it('an old suggestion is checked against the new material', async () => {
    const id = await setup(); let changed = false;
    const r = await P.regenerateSection(ids.sales, id, 2, 'approach', '', async () => { if (!changed) { changed = true; await P.saveEdit(ids.boss, id, 2, { intake: { supporting_material: NEW } }); } return JSON.stringify({ text: 'We plan around the fax.', material_used: [{ section: 'approach', quote: 'Orders arrive by fax from the kitchen.' }], questions: [] }); });
    await P.generateDraft(ids.sales, id, 3); await confirmAll(ids.sales, id); await P.decideSuggestion(ids.sales, id, 4, (r as { suggestions: string[] }).suggestions[0], true);
    const f = await flags(id); expect(f.some((x) => x.message.includes('by fax'))).toBe(true); expect(f.find((x) => x.kind === 'material_changed')!.message).toMatch(/Recommended approach/); expect(f.find((x) => x.kind === 'material_changed')!.message).not.toMatch(/Project scope/);
  });
  it('the quote is shown beside its section, without calling it correct', async () => { const html = await page(await setup()); expect(html).toMatch(/Found in the supporting material[^<]*:?.*Orders arrive by fax from the kitchen/); });
});

describe('M1: a failed first draft says why', () => {
  it('the daily limit', async () => { const { id } = await P.createProposal(ids.sales, INTAKE); process.env.DAILY_GENERATION_LIMIT = '0'; await refused(P.generateDraft(ids.sales, id, 1)); const html = await page(id); expect(html).toMatch(/What happened.*limit of 0 AI drafts/); expect(html).toMatch(/What to do next/); process.env.DAILY_GENERATION_LIMIT = '1000'; await P.generateDraft(ids.sales, id, 1); expect(await page(id)).not.toMatch(/What happened/); });
  it('two useless answers, not hidden by the call log, and cleared by a success', async () => {
    const claude = await fakeClaude(); for (const [k, v] of Object.entries({ AI_MODE: 'live', ANTHROPIC_API_KEY: 'k', CLAUDE_MODEL: 'm', ANTHROPIC_BASE_URL: claude.url })) vi.stubEnv(k, v);
    try { const { id } = await P.createProposal(ids.sales, INTAKE); claude.answers.push({ body: 'x' }, { body: 'x' }); await refused(P.generateDraft(ids.sales, id, 1)); expect(await page(id)).toMatch(/What happened.*after two tries.*What to do next/); await P.generateDraft(ids.sales, id, 1); expect(await page(id)).not.toMatch(/What happened/); } finally { await claude.stop(); }
  });
  it('a lost connection', async () => { const { id } = await P.createProposal(ids.sales, INTAKE); expect(await page(id, { draft: 'unknown' })).toMatch(/What happened.*no answer.*What to do next/i); expect(await page(id)).not.toMatch(/What happened/); await P.generateDraft(ids.sales, id, 1); expect(await page(id, { draft: 'unknown' })).not.toMatch(/What happened/); });
});

describe('M2: links and the PDF', () => {
  const client = async (token: string) => { const { default: Page } = await import('../../app/p/[token]/page'); return renderToStaticMarkup(await Page({ params: Promise.resolve({ token }) })); };
  it('no saved PDF: no download button, and the copy button says so', async () => {
    const id = await approved(); await refused(run(id, 'document')); expect(await page(id)).toContain('Copy the client link (web page only)'); const { token } = await P.copyLink(ids.sales, id, 2); expect(await client(token)).not.toContain('Download PDF');
    await run(id, null); expect(await client(token)).toContain('Download PDF'); expect(await page(id)).not.toContain('(web page only)');
  });
  it('an older version that was never sent cannot be shared for the first time, but a given link keeps working', async () => {
    const id = await approved(), other = await approved(); for (const x of [id, other]) await refused(run(x, 'email')); const { token } = await P.copyLink(ids.sales, other, 2);
    for (const x of [id, other]) await P.saveEdit(ids.sales, x, 2, { sections: { scope: 'New text.' } });
    expect(await refused(P.copyLink(ids.sales, id, 2))).toMatchObject({ status: 409, code: 'old_version' }); expect((await P.readByLink(token)).company_name).toBe('Obi Foods'); expect((await P.copyLink(ids.sales, other, 2)).token).toBe(token);
  });
});

it('Low: an approver who opens "New proposal" is told that another approver must approve it', async () => {
  const { default: New } = await import('../../app/(team)/new/page'), line = 'Another approver must approve proposals that you create.';
  gmail.who.role = 'approver'; expect(renderToStaticMarkup(await New())).toContain(line); gmail.who.role = 'salesperson'; expect(renderToStaticMarkup(await New())).not.toContain(line);
});
