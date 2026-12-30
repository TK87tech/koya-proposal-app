import { budgetAmounts } from './checks';
import type { Intake } from './intake';
import { LEFT_OUT } from './text';

/**
 * Removes the private budget, the price and the client's email address from text that goes to the writer, where they can be recognised. Not every wording is.
 * They have their own fields, but someone may repeat them in a long answer or in the material.
 * An amount is removed if its value is private and something shows that it is money: a currency, a price word, an hourly rate,
 * or the other end of the range. "10,000 orders" stays a fact. Amounts written in words are not recognised.
 */
const CODES = 'USD|GBP|EUR|NGN|THB|AUD|CAD|ZAR|KES|GHS', SIGNS = '[$£€₦฿₹₵¥]';
const BEFORE = `(?:(?:\\b[A-Z]{1,2})?${SIGNS}|\\b(?:${CODES}))\\s?`, AFTER = `\\s?(?:(?:(?:US|Australian|Canadian)\\s)?(?:${CODES}|dollars?|pounds?|euros?|naira|baht|rand|shillings?|cedis?)\\b|${SIGNS})`;
const CURRENCY_BEFORE = new RegExp(`${BEFORE}$`, 'i'), CURRENCY_AFTER = new RegExp(`^${AFTER}`, 'i');
const BETWEEN = new RegExp(`^(?:${AFTER})?\\s*(?:[-–—]|(?:up )?to|and|or)\\s*(?:${BEFORE})?$`, 'i');
/** 6000, 6,000.50, 6 000, 10k, 10 thousand, and 6.000,50 with a comma and exactly two digits for the cents. */
const AMOUNT = /(?<![\d.,])((?:\d{1,3}(?:[. \u00a0\u202f]\d{3})+|\d+),\d{2}|\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?!\d)|\d+(?:,\d{3})*)(\.\d+)?(\s?(?:k|thousand|m|million)\b)?(?!\d|[.,]\d)/gi;
const OTHER_MONEY = 'costs?|payments?|payable|paid|quote[ds]?|total|spent', SPENDING = 'pay(?:s|ing)?|spend(?:ing)?|afford';
const OURS = `${SPENDING}|price[ds]?|pricing|fees?|budgets?|charge[ds]?|charging|invest(?:ment)?|(?:hourly |monthly )?rates?`;
const PRICE_TALK = new RegExp(`\\b(?:${OTHER_MONEY}|${SPENDING}|price[ds]?|pricing|fees?|budgets?|charge[ds]?|invest(?:ment)?)\\b`, 'i');
/** The amount belongs to the word itself, such as "a budget of about 10,000" or "Fee: 75". */
const linked = (word: string) => new RegExp(`\\b(?:${word})\\b[\\s:,(=|–—-]*(?:(?:of|is|was|be|at|to|an?|about|around|only|up|roughly|nearly|under|over|than|more|less|no|now|you|us|them)[\\s:,]+){0,4}(?:${BEFORE})?$`, 'i');
const LINKED_OURS = linked(OURS), LINKED_OTHER = linked(OTHER_MONEY);
const THEN_PRICE = /^\s+(?:(?:is|was|the|our|your|an?|hourly|monthly|fixed|agreed|one-time)\s+){0,4}(?:price|fee|rate|budget|charge)s?\b/i;
/** A plural word straight after it makes it a count, such as "orders" or "days". */
const COUNT = /^\s+(?!(?:plus|less|unless|this|across)\b)[a-z]{3,}s\b/i;
const PERCENT = /^\s?(?:%|per ?cent\b)/i;
const RATE = { hour: /^\s?(?:(?:\/|per|an?|each|every)\s?(?:hour|hr|h)|hourly)\b/i, month: /^\s?(?:(?:\/|per|an?|each|every)\s?(?:month|mth)|monthly)\b/i };

const scale = (word = '') => (/^\s?(?:k|t)/i.test(word) ? 1e3 : /^\s?m/i.test(word) ? 1e6 : 1);
interface Found { start: number; end: number; n: number; by: number; money: boolean; count: boolean; secret: boolean; pair: boolean }

export function withoutPrivate(i: Intake): (s: string) => string {
  const read = budgetAmounts(i.private_budget);
  // In "8-10k" the 8 means 8,000, so a plain 8 is not private.
  const secrets = new Set([i.fee_min, i.fee_max, ...read.filter((n) => n >= 100 || !read.includes(n * 1000))].filter((n): n is number => !!n));
  const rates = (['hour', 'month'] as const).filter((u) => i.fee_basis === '' || i.fee_basis === (u === 'hour' ? 'hourly' : 'monthly') || new RegExp(u, 'i').test(i.private_budget)).map((u) => RATE[u]);
  const email = i.client_email ? new RegExp(i.client_email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi') : null;

  function clean(part: string, before: string): string {
    // "Budget:" on one line and "10,000" on the next belong together.
    const above = !/[a-z]{3}/i.test(part) || /[:=]\s*$/.test(before) ? `${before} ` : '';
    const found: Found[] = [...part.matchAll(AMOUNT)].map((m) => {
      const start = m.index, end = start + m[0].length, rest = part.slice(end), by = scale(m[3]);
      // "10.000" is ten thousand in many countries.
      const n = Number((/,\d{2}$/.test(m[1]) ? m[1].replace(/\./g, '').replace(',', '.') : /^\.\d{3}$/.test(m[2] ?? '') && m[1].length <= 3 ? m[1] + m[2].slice(1) : m[1] + (m[2] ?? '')).replace(/[,\s]/g, '')) * by;
      return { start, end, n, by, money: CURRENCY_BEFORE.test(part.slice(0, start)) || CURRENCY_AFTER.test(rest), count: COUNT.test(rest), secret: secrets.has(n), pair: false };
    });
    for (let k = 0; k + 1 < found.length; k++) {
      const a = found[k], b = found[k + 1];
      if (!BETWEEN.test(part.slice(a.end, b.start))) continue;
      const shared = a.by === 1 && b.by > 1 && a.n < 1000 && a.n * b.by < b.n;
      if (shared) { a.n *= b.by; a.secret = secrets.has(a.n); if (b.secret) a.secret = true; }
      a.count ||= b.count; a.money ||= b.money; b.money ||= a.money;
      if (a.secret && b.secret) a.pair = b.pair = true;
    }
    const talk = PRICE_TALK.test(above + part);
    let out = '', at = 0;
    for (const f of found) {
      const pre = part.slice(0, f.start), rest = part.slice(f.end);
      const isMoney = f.money || LINKED_OURS.test(above + pre) || THEN_PRICE.test(rest) || rates.some((r) => r.test(rest)) || (!f.count && (f.pair || LINKED_OTHER.test(above + pre) || (talk && f.n >= 100)));
      if (!f.secret || !isMoney || PERCENT.test(rest)) continue;
      const start = Math.max(at, f.start - (CURRENCY_BEFORE.exec(pre)?.[0].length ?? 0));
      out += part.slice(at, start) + LEFT_OUT; at = f.end + (CURRENCY_AFTER.exec(rest)?.[0].length ?? 0);
    }
    return out + part.slice(at);
  }

  return (text) => {
    let before = '';
    return (email ? text.replace(email, LEFT_OUT) : text).split(/((?<=[.!?])\s+|\n+)/).map((part) => {
      if (!part.trim()) return part;
      const done = clean(part, before);
      before = part;
      return done;
    }).join('');
  };
}
