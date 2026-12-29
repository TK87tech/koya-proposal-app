import { extractText as readPdf, getDocumentProxy } from 'unpdf';
import { describe, expect, it } from 'vitest';
import { proposalEmail } from '../lib/email';
import { extractText } from '../lib/extract';
import { IntakeSchema } from '../lib/intake';
import { makePdf } from '../lib/pdf';
import type { ClientProposal } from '../lib/proposals';
import { feeTerm, timelineTerm } from '../lib/terms';
import { blocks } from '../lib/text';
import { BASE } from './checks.cases';

const make = (given: Record<string, unknown> = {}, more: Partial<ClientProposal> = {}): ClientProposal => {
  const i = IntakeSchema.parse({ ...BASE, ...given });
  return { ref: 'KT-0007', version: 3, simulated: false, prepared: new Date('2026-12-29T10:00:00Z'), company_name: i.company_name, client_name: i.client_name, salesperson_name: i.salesperson_name, fee: feeTerm(i), timeline: timelineTerm(i),
    sections: { introduction: 'Thank you for speaking with us.', scope: 'One shared inbox.', approach: 'Step by step.', deliverables: '- Order workflow.\n- Monthly report.', next_steps: 'We will send an agreement.' }, ...more };
};
const textOf = async (b: Buffer) => { const r = await readPdf(await getDocumentProxy(new Uint8Array(b)), { mergePages: true }); return { text: r.text.replace(/\s+/g, ' '), pages: r.totalPages }; };

describe('the PDF', () => {
  it('has every section, the confirmed terms, and the date it was prepared, not the date of the call', async () => {
    const { text } = await textOf(await makePdf(make()));
    for (const x of ['Proposal for Obi Foods', 'Prepared for Ada Obi', 'Prepared by Sam Lee', '29 December 2026', '1. Introduction', '2. Project scope', '3. Recommended approach', '4. Deliverables', '5. Timeline', '6. Pricing', '7. Next steps', 'Order workflow.', 'One-time project fee', 'USD 6,000', '4 weeks', 'KT-0007, version 3', 'Page 1 of']) expect(text).toContain(x);
    expect(text).not.toContain('28 December'); expect(text).not.toContain('10,000'); expect(text).not.toMatch(/draft|simulated/i);
  });
  it('prints African, Turkish and accented names correctly', async () => expect((await textOf(await makePdf(make({ client_name: 'Anyanwụ Ọlá Çelik', company_name: 'Ẹ̀kọ́ & Söhne' })))).text).toContain('Anyanwụ Ọlá Çelik'));
  it('says openly when price and time are not agreed', async () => expect(((await textOf(await makePdf(make({ pricing_status: 'not_agreed', timeline_status: 'not_agreed' })))).text.match(/Still to be agreed with you/g))).toHaveLength(2));
  it('marks a draft and a simulated copy', async () => { const { text } = await textOf(await makePdf(make({}, { simulated: true }), true)); expect(text).toMatch(/not approved/); expect(text).toMatch(/simulated mode/); });
  it('a long proposal runs over several pages and loses nothing', async () => {
    const scope = Array.from({ length: 160 }, (_, n) => `- Work item number ${n + 1} for the shared inbox and its order sheet.`).join('\n'), p = make();
    const { text, pages } = await textOf(await makePdf({ ...p, sections: { ...p.sections, scope } })); expect(pages).toBeGreaterThan(3); for (const n of [1, 80, 160]) expect(text).toContain(`Work item number ${n} for`); expect(text).toContain('Warm regards');
  });
});

describe('the email text', () => {
  const mail = (g = {}, m = {}) => proposalEmail(make(g, m), 'http://localhost:3000/p/abc', 'KT-0007-V3');
  it('has the company in the subject, the link, the reference and the salesperson', () => { const { subject, body } = mail(); expect(subject).toBe('Proposal for Obi Foods'); for (const x of ['Hi Ada Obi,', 'http://localhost:3000/p/abc', 'Reference: KT-0007-V3', 'Sam Lee\nKoya Talent', 'project scope, recommended approach, deliverables, timeline and pricing details']) expect(body).toContain(x); expect(body).not.toContain('{{'); });
  it('does not claim a price or timeline that is not in the proposal', () => { const { body } = mail({ pricing_status: 'not_agreed', timeline_status: 'not_agreed' }); expect(body).not.toMatch(/pricing details/); expect(body).toContain('The timeline and price are still to be agreed with you.'); expect(mail({ pricing_status: 'not_agreed' }).body).toContain('The price is still to be agreed with you.'); });
  it('never contains the private budget', () => expect(mail().body).not.toContain('10,000'));
});

describe('text blocks and files', () => {
  it('splits paragraphs and lists the same way for the screen and the PDF', () => expect(blocks('One.\nStill one.\n\nTwo.\n- a\n- b\n1. c')).toEqual([{ type: 'text', text: 'One.\nStill one.' }, { type: 'text', text: 'Two.' }, { type: 'list', items: [{ mark: '•', text: 'a' }, { mark: '•', text: 'b' }, { mark: '1.', text: 'c' }] }]));
  const bytes = (s: string) => new TextEncoder().encode(s);
  const code = async (p: Promise<unknown>) => p.then(() => 'allowed', (e) => e.code);
  it('reads text and PDF files', async () => { expect((await extractText('a.TXT', bytes('Orders\r\narrive.'))).text).toBe('Orders\narrive.'); expect((await extractText('p.pdf', await makePdf(make()))).text).toContain('Obi Foods'); });
  it('says clearly what is wrong with a file', async () => { expect(await code(extractText('a.exe', bytes('x')))).toBe('file_type'); expect(await code(extractText('a.pdf', bytes('not a pdf')))).toBe('file_unreadable'); expect(await code(extractText('a.docx', bytes('no')))).toBe('file_unreadable'); expect(await code(extractText('a.txt', bytes('  ')))).toBe('file_empty'); expect(await code(extractText('a.txt', new Uint8Array(4_000_001)))).toBe('file_too_large'); });
  it('says when a long file was cut', async () => expect(await extractText('a.txt', bytes('x'.repeat(30_001)))).toMatchObject({ cut: true }));
});
