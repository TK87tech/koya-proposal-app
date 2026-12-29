import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { currentSender, gmailSender, SendRefused, type Email } from '../lib/email';
import { fakeGmail, type Mishap } from './standin';

let gmail: Awaited<ReturnType<typeof fakeGmail>>;
const printed: string[] = [];
beforeAll(async () => { gmail = await fakeGmail(); });
afterAll(() => gmail.stop());
beforeEach(() => {
  gmail.box.length = 0; gmail.state.mishap = ''; gmail.state.connections = 0; printed.length = 0;
  vi.stubEnv('EMAIL_MODE', 'gmail'); vi.stubEnv('GMAIL_USER', 'koya@example.com'); vi.stubEnv('GMAIL_APP_PASSWORD', 'abcd efgh ijkl mnop');
  for (const k of ['log', 'error', 'warn'] as const) vi.spyOn(console, k).mockImplementation((...a) => { printed.push(a.map(String).join(' ')); });
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const PDF = Buffer.from(`%PDF-1.7 ${'stand-in '.repeat(400)}`);
const email: Email = { reference: 'KT-0007-V2', to: 'client@example.com', subject: 'Proposal for Ẹ̀kọ́ Foods', body: 'Hi Ada,\n\nReference: KT-0007-V2', pdf: PDF, pdfSha256: 'x' };
const outcome = async (mishap: Mishap, more = {}) => { gmail.state.mishap = mishap; return gmailSender({ ...gmail.server, ...more })(email).then(() => 'sent', (e: Error) => (e instanceof SendRefused ? 'refused' : 'uncertain') + `: ${e.message}`); };

describe('the Gmail sender, with a stand-in for Gmail', () => {
  it('sends one email with the PDF, the header and the visible reference', async () => {
    const { id } = await gmailSender(gmail.server)(email); expect(id).toMatch(/@/); expect(gmail.box).toHaveLength(1);
    const m = gmail.box[0], unfolded = m.replace(/\r\n[ \t]+/g, ' ');
    expect(unfolded).toMatch(/^X-Koya-Reference: KT-0007-V2$/im); expect(unfolded).toMatch(/^To: client@example\.com$/m); expect(unfolded).toMatch(/^From: "?Koya Talent"? <koya@example\.com>$/m); expect(m).toContain('Reference: KT-0007-V2'); expect(unfolded).toMatch(/filename="?KT-0007-V2\.pdf/);
    const part = m.split(/\r\n--/).find((x) => /application\/pdf/.test(x))!; expect(Buffer.from(part.slice(part.indexOf('\r\n\r\n')).replace(/\s/g, ''), 'base64').equals(PDF)).toBe(true);
  });
  for (const x of ['no-greeting', 'bad-login', 'drop-at-login', 'bad-address', 'bad-message'] as const) it(`${x}: clearly failed, nothing sent`, async () => { expect(await outcome(x)).toMatch(/^refused/); expect(gmail.box).toHaveLength(0); });
  for (const x of ['silent-after-data', 'drop-after-data', 'closing-after-data', 'drop-second-connection'] as const) it(`${x}: uncertain, and no second try`, async () => { expect(await outcome(x)).toMatch(/^uncertain/); expect(gmail.box).toHaveLength(x === 'drop-second-connection' ? 0 : 1); expect(gmail.state.connections).toBe(2); });
  it('nobody listening: clearly failed', async () => expect(await outcome('', { port: 1 })).toMatch(/^refused: Gmail could not be reached/));
  it('a sign-in that took too long never starts sending late', async () => { expect(await outcome('', { startWithinMs: -1 })).toMatch(/^refused/); expect(gmail.box).toHaveLength(0); });
  it('without an account or password: refused before anything, never replaced by the simulated sender', () => { for (const k of ['GMAIL_USER', 'GMAIL_APP_PASSWORD']) { vi.stubEnv(k, ''); expect(() => currentSender()).toThrow(/not set up/); vi.stubEnv(k, 'x'); } });
  it('never prints the password or an address', async () => { for (const x of ['bad-login', 'bad-address', 'drop-after-data'] as const) expect(await outcome(x)).not.toMatch(/abcd|example\.com/); expect(printed.length).toBe(3); expect(printed.join()).not.toMatch(/abcd|example\.com/); });
});
