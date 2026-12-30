import { createHash } from 'crypto';
import { z } from 'zod';
import { claudeWriter } from './claude';
import { AppError } from './errors';
import { findGaps, type Intake } from './intake';
import { AI_SECTIONS, isAiSection, SECTION_TITLES, STANDARD_NEXT_STEPS, type AiSectionKey, type Sections } from './sections';

/**
 * Writes the proposal text. Fake mode is at the end of this file, the live writer is in lib/claude.ts.
 * Everything else is shared: what may be sent, the format check, the one retry and the quote check.
 */

/** The only fields the writer may see. A new form field stays private until it is added here. */
const SENT = ['client_name', 'company_name', 'date_of_call', 'salesperson_name', 'client_needs_summary', 'project_scope', 'exclusions', 'goals_and_objectives', 'recommended_services', 'supporting_name', 'supporting_material'] as const;
export type AiInput = Pick<Intake, (typeof SENT)[number]>;
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const MONEY_WORD = '\\b(?:price[ds]?|pricing|fees?|budgets?|costs?|pay(?:s|ing|ments?|able)?|paid|charge[ds]?|invest(?:ment)?|quote[ds]?|total|spend(?:ing)?|spent|afford)\\b';
const PRICE_TALK = new RegExp(MONEY_WORD, 'i');
/** The amount belongs to the price word itself, such as "a budget of about 10,000". */
const LINKED = `(?<=${MONEY_WORD}[\\s:,(]*(?:(?:of|is|was|be|at|to|an?|about|around|only|up|roughly|nearly|under|over|than|more|less|no)[\\s:,]+){0,4})`;
/**
 * The email address, the private budget and the price have their own fields, but someone may repeat them in a long answer or the material.
 * An amount is removed if a currency stands beside it, or if its sentence is about a price. "6,000 orders" stays a fact.
 */
function withoutPrivate(i: Intake): (s: string) => string {
  const budget = [...i.private_budget.matchAll(/(\d[\d,]*(?:\.\d+)?)\s?(k\b)?/gi)].map((m) => Number(m[1].replace(/,/g, '')) * (m[2] ? 1000 : 1));
  const sign = '(?:[A-Z]{0,2}[$£€₦฿₹₵¥]|\\b(?:USD|GBP|EUR|NGN|THB|AUD|CAD|ZAR|KES|GHS))', name = '(?:USD|GBP|EUR|NGN|THB|AUD|CAD|ZAR|KES|GHS|dollars?|pounds?|euros?|naira|baht|rand|shillings?|cedis?)\\b';
  const withCurrency: RegExp[] = [], alone: RegExp[] = [];
  for (const n of new Set([i.fee_min, i.fee_max, ...budget])) {
    if (!n) continue;
    const forms = [n.toFixed(2), ...(Number.isInteger(n) ? [n.toFixed(1), `${n.toLocaleString('en-US')}.0`] : []), n.toLocaleString('en-US', { minimumFractionDigits: 2 }), String(n), n.toLocaleString('en-US')].map(escaped);
    if (n >= 1000) forms.push(`${escaped(String(n / 1000))}\\s?k\\b`);
    const amount = `(?<![\\d.,])(?:${[...new Set(forms)].join('|')})(?!\\d|[.,]\\d)`;
    withCurrency.push(new RegExp(`${sign}\\s?${amount}|${amount}\\s?(?:${name}|[$£€₦฿₹₵¥])`, 'gi'));
    // A small number in the budget field, such as "3 months", is too common to remove on its own.
    if (n < 100) continue;
    // A plural word straight after it, such as "orders", makes it a count, unless the amount belongs to the price word.
    alone.push(new RegExp(`${LINKED}${amount}`, 'gi'), new RegExp(`${amount}(?!\\s+(?!(?:plus|less|unless|this|across)\\b)[a-z]{3,}s\\b)`, 'gi'));
  }
  const drop = (t: string, all: RegExp[]) => all.reduce((x, r) => x.replace(r, '[left out]'), t);
  return (text) => {
    let before = '';
    return (i.client_email ? text.replace(new RegExp(escaped(i.client_email), 'gi'), '[left out]') : text).split(/((?<=[.!?])\s+|\n+)/).map((part) => {
      if (!part.trim()) return part;
      // "Budget:" on one line and "10,000" on the next belong together.
      const about = /[a-z]{3}/i.test(part) ? part : `${before} ${part}`;
      before = part;
      const clean = drop(part, withCurrency);
      return PRICE_TALK.test(about) ? drop(clean, alone) : clean;
    }).join('');
  };
}
export function aiInput(i: Intake): AiInput {
  const clean = withoutPrivate(i);
  return Object.fromEntries(SENT.map((k) => [k, clean(i[k])])) as AiInput;
}

export interface AiRequest {
  input: AiInput;
  /** Set when only one section is rewritten. */
  section?: AiSectionKey;
  current?: Record<AiSectionKey, string>;
  instruction?: string;
  /** Why the first answer was refused. Set on the retry only. */
  problem?: string;
}
/** What one call cost. The tokens are unknown when no answer came back. */
export interface Call { model: string; input_tokens: number | null; output_tokens: number | null; result: string; ms: number }
export type LogCall = (c: Call) => void;
/** Takes a request and returns raw text, which should be JSON. Reports each call, also one with a useless answer, because that is paid too. */
export type Model = (r: AiRequest, log?: LogCall) => Promise<string>;
/** An answer came back but cannot be used. The message tells the writer why, on the retry. */
export class BadAnswer extends Error {}

const text = z.string().trim().min(1).max(6000);
const extras = {
  material_used: z.array(z.strictObject({ section: z.enum(AI_SECTIONS), quote: z.string().trim().min(1).max(600) })).max(12),
  questions: z.array(z.string().trim().min(1).max(300)).max(6),
};
// Strict: an extra section, such as "pricing", is refused.
export const DraftSchema = z.strictObject({ introduction: text, scope: text, approach: text, deliverables: text, ...extras });
export const SectionSchema = z.strictObject({ text, ...extras });

export interface Quote { section: AiSectionKey; quote: string; verified: boolean }
/** Which material each section was written from, as a fingerprint. */
export type WrittenFrom = Partial<Record<AiSectionKey, string>>;
interface Result { material_used: Quote[]; questions: string[]; written_from: WrittenFrom; simulated: boolean; attempts: number }
export interface Draft extends Result { sections: Sections }
export interface SectionDraft extends Result { section: AiSectionKey; text: string }

const plain = (s: string) => s.normalize('NFKC').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();
/** A quote counts only if it is really in the material. A very short quote would match anything, so it does not count. */
const isInMaterial = (quote: string, material: string) => plain(quote).length >= 12 && plain(material).includes(plain(quote));
export const materialHash = (i: Intake) => createHash('sha256').update(plain(i.supporting_material)).digest('hex').slice(0, 16);
const checkQuotes = (used: Omit<Quote, 'verified'>[], i: Intake): Quote[] => used.map((m) => ({ ...m, verified: isInMaterial(m.quote, i.supporting_material) }));

/** The quotes, looked up again in the material as it is now. The saved "verified" is never trusted, because the material may have changed. */
export const currentQuotes = (d: Pick<Result, 'material_used'>, i: Intake): Quote[] => checkQuotes(d.material_used, i);
/** Questions for a person, for checkProposal(). A quote that is not in the material becomes one too. */
export const reviewQuestions = (d: Pick<Result, 'questions' | 'material_used'>, i: Intake): string[] => [
  ...d.questions,
  ...currentQuotes(d, i).filter((m) => !m.verified).map((m) => `The ${SECTION_TITLES[m.section]} section says it used "${m.quote}", but this is not in the supporting material. Where does it come from?`),
];

function currentModel(): { model: Model; simulated: boolean } {
  const mode = process.env.AI_MODE || 'fake';
  if (mode === 'fake') return { model: fakeModel, simulated: true };
  if (mode === 'live') return { model: claudeWriter(), simulated: false };
  throw new AppError(500, 'AI_MODE must be "fake" or "live".', 'ai_mode');
}

/** One call, and one retry that says what was wrong. Never a third call, to protect the budget. */
async function ask<T>(model: Model, request: AiRequest, schema: z.ZodType<T>, log?: LogCall): Promise<{ value: T; attempts: number }> {
  let problem = '';
  for (let attempts = 1; attempts <= 2; attempts++) {
    let raw: string;
    try { raw = await model(problem ? { ...request, problem } : request, log); } catch (e) {
      if (e instanceof AppError) throw e;
      problem = e instanceof BadAnswer ? e.message : 'The writing service did not answer.';
      continue;
    }
    let json: unknown;
    try { json = JSON.parse(raw); } catch { problem = 'The answer was not valid JSON.'; continue; }
    const r = schema.safeParse(json);
    if (r.success) return { value: r.data, attempts };
    problem = r.error.issues.slice(0, 5).map((x) => `${x.path.join('.') || 'answer'}: ${x.message}`).join('. ');
  }
  throw new AppError(502, 'The proposal text could not be written after two tries. Nothing was changed. Try again, or write the sections by hand.', 'ai_failed', { reason: problem });
}

export function stopIfMissing(i: Intake) {
  const gaps = findGaps(i).filter((g) => g.level === 'write');
  if (gaps.length) throw new AppError(422, `Before a draft can be written: ${gaps.map((g) => g.question).join(' ')}`, 'missing_information', { gaps });
}

/** `use` is for tests only. */
export async function writeDraft(i: Intake, use?: Model, log?: LogCall): Promise<Draft> {
  stopIfMissing(i);
  const { model, simulated } = use ? { model: use, simulated: true } : currentModel();
  const { value, attempts } = await ask(model, { input: aiInput(i) }, DraftSchema, log);
  const { material_used, questions, ...written } = value;
  return { sections: { ...written, next_steps: STANDARD_NEXT_STEPS }, material_used: checkQuotes(material_used, i), questions, written_from: Object.fromEntries(AI_SECTIONS.map((k) => [k, materialHash(i)])), simulated, attempts };
}

/** Rewrites one section and returns only that section, so the others cannot change. */
export async function rewriteSection(i: Intake, sections: Sections, section: string, instruction = '', use?: Model, log?: LogCall): Promise<SectionDraft> {
  if (!isAiSection(section)) throw new AppError(400, 'This section cannot be rewritten by the AI.', 'bad_section');
  stopIfMissing(i);
  const { model, simulated } = use ? { model: use, simulated: true } : currentModel();
  const clean = withoutPrivate(i);
  const current = Object.fromEntries(AI_SECTIONS.map((k) => [k, clean(sections[k])])) as Record<AiSectionKey, string>;
  const { value, attempts } = await ask(model, { input: aiInput(i), section, current, instruction: clean(instruction.trim().slice(0, 1000)) }, SectionSchema, log);
  // Quotes are only kept for the section that was rewritten.
  const used = value.material_used.filter((m) => m.section === section);
  return { section, text: value.text, material_used: checkQuotes(used, i), questions: value.questions, written_from: { [section]: materialHash(i) }, simulated, attempts };
}

// ---------------------------------------------------------------------------------------------
// Fake mode. Arranges the salesperson's own words with fixed sentences. No Claude, no cost.
// It shows that the steps work. It says nothing about how well Claude writes.

const lines = (s: string) => s.split(/\n+|(?<=[.!?;])\s+/).map((l) => l.replace(/^[-*•\s]+|[;\s]+$/g, '')).filter(Boolean);
const end = (s: string) => (/[.!?]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);
const words = (s: string) => new Set(s.toLowerCase().match(/[a-z]{5,}/g) ?? []);

/** The sentence in the material that shares the most words with the request. Prices are skipped, as Claude will be told to do. */
function bestQuote(i: AiInput): string {
  const topic = words(`${i.client_needs_summary} ${i.project_scope} ${i.recommended_services}`);
  let best = '', top = 0;
  for (const l of lines(i.supporting_material)) {
    if (l.length < 12 || l.length > 600 || /[$£€₦฿]|\b(?:price|fee|cost|budget|quote[ds]?|USD|GBP|EUR|NGN)\b/i.test(l)) continue;
    const score = [...words(l)].filter((w) => topic.has(w)).length;
    if (score > top) { best = l; top = score; }
  }
  return best;
}

export const fakeModel: Model = async ({ input: i, section, instruction }) => {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(i.date_of_call) ? ` on ${new Date(i.date_of_call).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}` : '';
  const quote = bestQuote(i);
  const goals = i.goals_and_objectives ? `\n\nWhat you want from this work: ${end(i.goals_and_objectives)}` : '';
  const all: Record<AiSectionKey, string> = {
    introduction: `Thank you for speaking with us${day}. This is what we understood about ${i.company_name}: ${end(i.client_needs_summary)}${goals}`,
    scope: `${end(i.project_scope)}${i.exclusions.trim() ? `\n\nNot included:\n${lines(i.exclusions).map((l) => `- ${end(l)}`).join('\n')}` : ''}`,
    approach: `We will start by confirming with you how the work is done today. We will then prepare the services listed in this proposal and review them with you.${quote ? `\n\nWe will also take this into account from the material you shared: ${end(quote)}` : ''}`,
    deliverables: lines(i.recommended_services).map((l) => `- ${end(l)}`).join('\n'),
  };
  const material_used = quote ? [{ section: 'approach', quote }] : [];
  if (!section) {
    const questions = i.exclusions.trim() || /\b(?:not|exclud\w*|except|without|only)\b/i.test(i.project_scope) ? [] : ['What is not included in this project? The scope does not say.'];
    return JSON.stringify({ ...all, material_used, questions });
  }
  const lead: Record<AiSectionKey, string> = { introduction: 'It was good to speak with you.', scope: 'This is the work we will do.', approach: 'We will work closely with you.', deliverables: 'You will receive:' };
  return JSON.stringify({
    text: `${lead[section]}\n\n${all[section]}`,
    material_used: material_used.filter((m) => m.section === section),
    questions: instruction ? [`Simulated mode cannot follow the instruction "${instruction.slice(0, 200)}". Is the text still right?`] : [],
  });
};
