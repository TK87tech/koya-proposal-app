import { afterEach, describe, expect, it, vi } from 'vitest';
import { aiInput, reviewQuestions, rewriteSection, writeDraft, type AiRequest, type Model } from '../lib/ai';
import { checkProposal } from '../lib/checks';
import { IntakeSchema } from '../lib/intake';
import { STANDARD_NEXT_STEPS } from '../lib/sections';
import { BASE } from './checks.cases';

const intake = (given: Record<string, unknown> = {}) => IntakeSchema.parse({ ...BASE, ...given });
const MATERIAL = 'Orders arrive as PDF files from 14 shops. The office is painted blue.';
const good = { introduction: 'Hello.', scope: 'One inbox.', approach: 'We will start.', deliverables: '- A workflow.', material_used: [], questions: [] };
/** A model that gives these answers in order and remembers what it was asked. */
const script = (...answers: (unknown | Error)[]) => {
  const asked: AiRequest[] = [];
  const model: Model = async (r) => { asked.push(r); const a = answers[asked.length - 1]; if (a instanceof Error) throw a; return typeof a === 'string' ? a : JSON.stringify(a); };
  return { model, asked };
};
const error = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as { status: number; code: string; message: string; extra: Record<string, unknown> }; } throw new Error('expected an error'); };
afterEach(() => vi.unstubAllEnvs());

describe('what is sent', () => {
  const secret = { private_budget: 'BUDGET-99', pricing_notes: 'PRICE-NOTE', timeline_notes: 'TIME-NOTE', client_email: 'secret@example.com', fee_min: 7777, fee_max: 8888, currency: 'GBP', fee_basis: 'hourly', timeline_min: 91, timeline_max: 92, timeline_unit: 'months' };
  it('only the listed fields', () => expect(Object.keys(aiInput(intake(secret))).sort()).toEqual(['client_name', 'client_needs_summary', 'company_name', 'date_of_call', 'exclusions', 'goals_and_objectives', 'project_scope', 'recommended_services', 'salesperson_name', 'supporting_material', 'supporting_name']));
  it('no budget, price, timeline, notes or email, in a draft, a rewrite or a retry', async () => {
    const a = script('bad', good), b = script('bad', { text: 'New.', material_used: [], questions: [] });
    await writeDraft(intake(secret), a.model);
    await rewriteSection(intake(secret), { ...good, next_steps: 'x' }, 'scope', 'Shorter', b.model);
    expect([...a.asked, ...b.asked]).toHaveLength(4);
    for (const r of [...a.asked, ...b.asked]) expect(JSON.stringify(r)).not.toMatch(/BUDGET-99|PRICE-NOTE|TIME-NOTE|secret@|7777|8888|GBP|hourly|\b9[12]\b|months/);
  });
});

describe('one retry, then a clear message', () => {
  it('no retry when the first answer is good', async () => { const s = script(good); expect((await writeDraft(intake(), s.model)).attempts).toBe(1); expect(s.asked).toHaveLength(1); });
  const { scope: _s, ...noScope } = good; void _s;
  const bad: [string, unknown, RegExp][] = [
    ['not JSON', 'Here is your proposal!', /JSON/], ['a missing section', noScope, /scope/], ['an empty section', { ...good, scope: '  ' }, /scope/],
    ['an extra price section', { ...good, pricing: 'USD 1' }, /pricing/], ['too long', { ...good, scope: 'a'.repeat(6001) }, /scope/], ['null', 'null', /answer/],
    ['a service failure', new Error('socket hang up sk-secret'), /did not answer/],
  ];
  for (const [name, first, reason] of bad) it(`retries after ${name}, with the reason`, async () => {
    const s = script(first, good);
    expect((await writeDraft(intake(), s.model)).attempts).toBe(2);
    expect(s.asked[0].problem).toBeUndefined(); expect(s.asked[1].problem).toMatch(reason); expect(s.asked[1].problem).not.toMatch(/sk-secret/);
  });
  it('stops after two', async () => {
    const s = script('bad', 'bad', good), e = await error(writeDraft(intake(), s.model));
    expect(s.asked).toHaveLength(2); expect(e).toMatchObject({ status: 502, code: 'ai_failed' }); expect(e.message).toMatch(/Nothing was changed/);
  });
});

describe('missing information and mode', () => {
  it('stops before the call and says what to ask', async () => {
    const s = script(good), e = await error(writeDraft(intake({ project_scope: 'TBC' }), s.model));
    expect(s.asked).toHaveLength(0); expect(e).toMatchObject({ status: 422, code: 'missing_information' }); expect(e.message).toMatch(/What does the client want built/);
  });
  it('fake is the default and is labelled', async () => { vi.stubEnv('AI_MODE', ''); expect((await writeDraft(intake())).simulated).toBe(true); });
  it('live without a key is refused, never replaced by fake', async () => { vi.stubEnv('AI_MODE', 'live'); vi.stubEnv('ANTHROPIC_API_KEY', ''); expect(await error(writeDraft(intake()))).toMatchObject({ code: 'ai_not_ready' }); });
  it('an unknown mode is refused', async () => { vi.stubEnv('AI_MODE', 'Live'); expect(await error(writeDraft(intake()))).toMatchObject({ code: 'ai_mode' }); });
});

describe('quotes from the material', () => {
  const quoted = async (quote: string) => writeDraft(intake({ supporting_material: MATERIAL }), script({ ...good, material_used: [{ section: 'approach', quote }] }).model);
  it('a real quote is verified, whatever its spacing or capitals', async () => { for (const t of ['Orders arrive as PDF files from 14 shops.', 'orders  arrive as\nPDF files']) expect((await quoted(t)).material_used[0].verified).toBe(true); });
  for (const t of ['Orders arrive as PDF files from 40 shops.', 'The client is happy to pay more.', 'a', 'blue.'])
    it(`not verified, and a person is asked: ${t}`, async () => {
      const d = await quoted(t); expect(d.material_used[0].verified).toBe(false);
      const f = checkProposal(intake({ supporting_material: MATERIAL }), d.sections, reviewQuestions(d, intake({ supporting_material: MATERIAL })));
      expect(f.some((x) => x.kind === 'question' && x.severity === 'confirm' && x.message.includes(t))).toBe(true);
    });
});

describe('one section', () => {
  const sections = { introduction: 'A.', scope: 'B.', approach: 'C.', deliverables: 'D.', next_steps: 'E.' };
  it('returns only that section', async () => {
    const d = await rewriteSection(intake(), sections, 'scope', 'Make it shorter');
    expect(d.section).toBe('scope'); expect(d).not.toHaveProperty('sections'); expect(d.text).not.toBe('B.');
    expect(sections).toEqual({ introduction: 'A.', scope: 'B.', approach: 'C.', deliverables: 'D.', next_steps: 'E.' });
    expect(d.questions[0]).toMatch(/Simulated mode cannot follow/);
  });
  it('refuses the standard closing, price and timeline', async () => { for (const k of ['next_steps', 'pricing', 'timeline', '__proto__']) expect(await error(rewriteSection(intake(), sections, k))).toMatchObject({ code: 'bad_section' }); });
});

describe('fake draft', () => {
  it('is the same every time and never blocked for a normal request', async () => {
    const a = await writeDraft(intake()), b = await writeDraft(intake());
    expect(a).toEqual(b); expect(a.sections.next_steps).toBe(STANDARD_NEXT_STEPS);
    expect(checkProposal(intake(), a.sections, reviewQuestions(a, intake())).filter((f) => f.severity === 'block')).toEqual([]);
  });
  it('uses the relevant sentence from the material', async () => {
    const d = await writeDraft(intake({ supporting_material: MATERIAL }));
    expect(d.sections.approach).toContain('14 shops'); expect(JSON.stringify(d.sections)).not.toContain('painted blue');
    expect(d.material_used).toEqual([{ section: 'approach', quote: 'Orders arrive as PDF files from 14 shops.', verified: true }]);
  });
  it('works with only the required fields', async () => {
    const d = await writeDraft(intake({ goals_and_objectives: '', date_of_call: '', supporting_material: '' }));
    expect(d.material_used).toEqual([]); expect(JSON.stringify(d.sections)).not.toMatch(/undefined|null|Invalid/);
  });
});
