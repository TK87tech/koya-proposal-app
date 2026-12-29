import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as HEALTH } from '../../app/api/health/route';
import { gmailSender } from '../../lib/email';
import * as P from '../../lib/proposals';
import { fakeClaude, fakeGmail } from '../standin';
import { approved, ids, INTAKE, pdf, refused, useDatabase } from './help';

const db = useDatabase('live_test');
let claude: Awaited<ReturnType<typeof fakeClaude>>, gmail: Awaited<ReturnType<typeof fakeGmail>>;
beforeAll(async () => { claude = await fakeClaude(); gmail = await fakeGmail(); });
afterAll(async () => { await claude.stop(); await gmail.stop(); });
beforeEach(() => { claude.got.length = 0; claude.answers.length = 0; gmail.box.length = 0; gmail.state.mishap = ''; vi.spyOn(console, 'log').mockImplementation(() => {}); vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(async () => { vi.unstubAllEnvs(); vi.restoreAllMocks(); await db.up(); });
const live = () => { for (const [k, v] of Object.entries({ AI_MODE: 'live', ANTHROPIC_API_KEY: 'sk-ant-test-key', CLAUDE_MODEL: 'claude-test-model', ANTHROPIC_BASE_URL: claude.url })) vi.stubEnv(k, v); };
const sender = () => { vi.stubEnv('GMAIL_USER', 'koya@example.com'); vi.stubEnv('GMAIL_APP_PASSWORD', 'abcd efgh'); return gmailSender(gmail.server); };
const history = async (id: string, type: string) => (await P.getProposal(id)).events.filter((e) => e.type === type);

describe('live writing, saved in the real database', () => {
  it('the draft is not marked simulated, and each call is in the history with its model and tokens', async () => {
    live(); claude.answers.push({ body: 'bad' }); const { id } = await P.createProposal(ids.sales, INTAKE); await P.generateDraft(ids.sales, id, 1);
    expect((await P.getProposal(id)).current.ai.simulated).toBe(false); const calls = await history(id, 'ai_call'); expect(calls).toHaveLength(2); expect(calls[0].message).toBe('Claude call, claude-test-model, 1200 tokens in, 340 tokens out');
  });
  it('a failed draft changes nothing, but its calls are still logged', async () => {
    live(); claude.answers.push({ body: 'bad' }, { body: 'bad' }); const { id } = await P.createProposal(ids.sales, INTAKE); expect((await refused(P.generateDraft(ids.sales, id, 1))).code).toBe('ai_failed');
    expect((await P.getProposal(id)).current_version).toBe(1); expect(await history(id, 'ai_call')).toHaveLength(2); expect(await history(id, 'ai_failed')).toHaveLength(1);
  });
  it('the daily limit stops the request before Claude is called', async () => { live(); const { id } = await P.createProposal(ids.sales, INTAKE); process.env.DAILY_GENERATION_LIMIT = '0'; expect((await refused(P.generateDraft(ids.sales, id, 1))).code).toBe('daily_limit'); expect(claude.got).toHaveLength(0); });
});

describe('Gmail sending, recorded in the real database', () => {
  const send = (id: string, s = sender()) => P.sendProposal(ids.sales, id, 2, { makePdf: pdf, send: s });
  it('accepted: sent once, not simulated, and a second click sends nothing', async () => { const id = await approved(); await send(id); expect((await send(id)).already).toBe(true); expect(gmail.box).toHaveLength(1); const [d] = (await P.getProposal(id)).deliveries; expect(d).toMatchObject({ status: 'sent', simulated: false }); expect(gmail.box[0]).toContain(d.reference); });
  it('refused: failed, and a person can send again', async () => { const id = await approved(); gmail.state.mishap = 'bad-address'; expect((await refused(send(id))).code).toBe('send_failed'); expect((await P.getProposal(id)).deliveries[0]).toMatchObject({ status: 'failed', link_active: false }); gmail.state.mishap = ''; await send(id); expect(gmail.box).toHaveLength(1); });
  it('connection lost after Gmail took the email: uncertain, and another click sends nothing', async () => { const id = await approved(); gmail.state.mishap = 'drop-after-data'; expect((await refused(send(id))).code).toBe('send_uncertain'); gmail.state.mishap = ''; expect((await refused(send(id))).code).toBe('send_uncertain'); expect(gmail.box).toHaveLength(1); expect((await P.getProposal(id)).deliveries[0].status).toBe('uncertain'); });
  it('the daily limit stops the email before Gmail is contacted', async () => { const id = await approved(); process.env.DAILY_EMAIL_LIMIT = '0'; const before = gmail.state.connections; expect((await refused(send(id))).code).toBe('daily_limit'); expect(gmail.state.connections).toBe(before); });
});

describe('/api/health', () => {
  it('says ok, or unavailable without any detail', async () => {
    const up = await HEALTH(); expect(up.status).toBe(200); expect(await up.json()).toEqual({ status: 'ok' });
    await db.down(); const down = await HEALTH(); expect(down.status).toBe(503); expect(await down.json()).toEqual({ status: 'unavailable' });
  });
});
