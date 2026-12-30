import { z } from 'zod';

const t = (max: number) => z.string().trim().max(max).refine((s) => !s.includes('\0'), 'This contains a character that cannot be saved. Type it again, or paste it as plain text.').default('');
/** One line only: a line break in a name or an address could change the email it is printed in. Text direction marks can make an address look like another one. */
const line = (max: number) => z.string().trim().max(max).refine((s) => !/[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(s), 'Use one line only, without tabs or hidden characters.').default('');

/**
 * Numbers are read exactly as typed or refused. Never guess: "6000,50" could mean 6,000.50 or 600,050.
 * Supported: 6000, 6,000, 6,000.50. Commas separate thousands, a point separates cents.
 */
const number = (pattern: RegExp, help: string) => z.union([z.string(), z.number(), z.null()]).default('').transform((v, ctx): number | null => {
  if (v === null) return null;
  const text = String(v).trim();
  if (text === '') return null;
  const value = pattern.test(text) ? Number(text.replace(/,/g, '')) : NaN;
  if (!(value > 0) || value > 1e10) { ctx.addIssue({ code: 'custom', message: `"${text.slice(0, 40)}" is not clear. ${help}` }); return z.NEVER; }
  return value;
});
const amount = number(/^(?:0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d{1,2})?$/, 'Type the amount like 6000 or 6,000.50, without a currency sign.');
const whole = number(/^[1-9]\d{0,3}$/, 'Type a whole number, like 4. For half weeks, use days.');

export const CURRENCIES = ['USD', 'GBP', 'EUR', 'NGN', 'THB', 'AUD', 'CAD', 'ZAR', 'KES', 'GHS'] as const;

/** When something is not agreed, its number fields are not on the form, so whatever is still in them is cleared and never read. The notes stay. */
export function clearHidden<T extends Record<string, unknown>>(raw: T): T {
  return { ...raw, ...(raw.pricing_status === 'agreed' ? {} : { fee_min: '', fee_max: '' }), ...(raw.timeline_status === 'agreed' ? {} : { timeline_min: '', timeline_max: '' }) };
}

export const IntakeSchema = z.preprocess((raw) => (raw && typeof raw === 'object' && !Array.isArray(raw) ? clearHidden(raw as Record<string, unknown>) : raw), z.object({
  client_name: line(120),
  client_email: line(200),
  company_name: line(160),
  date_of_call: line(10),
  salesperson_name: line(120),
  client_needs_summary: t(4000),
  project_scope: t(4000),
  exclusions: t(2000),
  goals_and_objectives: t(4000),
  recommended_services: t(4000),
  timeline_status: z.enum(['', 'agreed', 'not_agreed']).default(''),
  timeline_min: whole,
  timeline_max: whole,
  timeline_unit: z.enum(['', 'days', 'weeks', 'months']).default(''),
  timeline_notes: t(1500),
  pricing_status: z.enum(['', 'agreed', 'not_agreed']).default(''),
  fee_basis: z.enum(['', 'one_time', 'monthly', 'hourly']).default(''),
  fee_min: amount,
  fee_max: amount,
  currency: z.enum(['', ...CURRENCIES]).default(''),
  pricing_notes: t(1500),
  private_budget: t(200),
  supporting_material: t(30000),
  supporting_name: line(200),
}));
export type Intake = z.infer<typeof IntakeSchema>;

export interface Gap { field: string; label: string; question: string; level: 'write' | 'submit' }

const VAGUE = /^(tb[cda]|n\/?a|none|nil|unknown|asap|soon|later|not sure|pending|to be (confirmed|decided|agreed|discussed)|same as (before|usual)|as discussed|[?\-.\s]+|x+|test)[.!?]*$/i;
export const isVague = (s: string) => !s.trim() || VAGUE.test(s.trim());
export const isEmail = (s: string) => /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[a-z]{2,}$/i.test(s);
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;

/** Today's date where the sales team works. */
export const localDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: process.env.APP_TIMEZONE || 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

/** What is missing or too vague to use. "write" stops the draft, "submit" stops approval. */
export function findGaps(i: Intake, today = new Date()): Gap[] {
  const gaps: Gap[] = [];
  const add = (field: string, label: string, question: string, level: Gap['level']) => gaps.push({ field, label, question, level });
  if (isVague(i.client_name)) add('client_name', 'Client name', 'Who is the proposal addressed to?', 'write');
  if (isVague(i.company_name)) add('company_name', 'Company name', 'Which company is this for?', 'write');
  const long: [keyof Intake, string, string, Gap['level']][] = [
    ['client_needs_summary', "Client's needs", 'What problem did the client describe on the call?', 'write'],
    ['project_scope', 'Project scope', 'What does the client want built or delivered, and what is left out?', 'write'],
    ['recommended_services', 'Services or deliverables', 'What exactly will the client receive?', 'write'],
    ['goals_and_objectives', 'Goals', 'What result does the client want from this work?', 'submit'],
  ];
  for (const [f, label, question, level] of long) {
    const v = String(i[f] ?? '');
    if (isVague(v)) add(f, label, question, level);
    else if (v.length < 15) add(f, label, `"${v}" is too short to write from. ${question}`, level);
  }
  if (!isEmail(i.client_email)) add('client_email', 'Client email', i.client_email ? `"${i.client_email}" is not a complete email address.` : 'Where should the approved proposal be sent?', 'submit');
  if (!isDate(i.date_of_call)) add('date_of_call', 'Date of call', 'When did the call take place?', 'submit');
  else if (i.date_of_call > localDay(today)) add('date_of_call', 'Date of call', 'The call date is in the future. Is it correct?', 'submit');
  if (isVague(i.salesperson_name)) add('salesperson_name', 'Salesperson', 'Whose name goes on the proposal?', 'submit');
  if (i.timeline_status === '') add('timeline_min', 'Timeline', 'How long will the work take? If it is not agreed, choose "Not agreed yet".', 'submit');
  if (i.timeline_status === 'agreed' && !i.timeline_min) add('timeline_min', 'Timeline', 'The timeline is marked as agreed, but no length is given.', 'submit');
  if (i.timeline_status === 'agreed' && !i.timeline_unit) add('timeline_unit', 'Timeline', 'Is the timeline in days, weeks or months?', 'submit');
  if (i.timeline_status === 'agreed' && i.timeline_min && i.timeline_max && i.timeline_max < i.timeline_min) add('timeline_max', 'Timeline', 'The longest time is shorter than the shortest time.', 'submit');
  if (i.pricing_status === '') add('fee_min', 'Price', 'What price was discussed? If it is not agreed, choose "Not agreed yet".', 'submit');
  if (i.pricing_status === 'agreed' && !i.fee_min) add('fee_min', 'Price', 'The price is marked as agreed, but no amount is given.', 'submit');
  if (i.pricing_status === 'agreed' && !i.currency) add('currency', 'Price', 'Which currency is the price in?', 'submit');
  if (i.pricing_status === 'agreed' && !i.fee_basis) add('fee_basis', 'Price', 'Is this a one-time fee, a monthly fee or an hourly rate?', 'submit');
  if (i.pricing_status === 'agreed' && i.fee_min && i.fee_max && i.fee_max < i.fee_min) add('fee_max', 'Price', 'The highest price is lower than the lowest price.', 'submit');
  return gaps;
}
