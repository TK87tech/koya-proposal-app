import { createHash } from 'crypto';
import { unprintable } from './fonts';
import type { Intake } from './intake';
import { SECTION_TITLES, SECTIONS, type Sections } from './sections';
import { feeTerm, timelineTerm } from './terms';
import { isLeftOut, LEFT_OUT, pieces } from './text';

/**
 * Checks the proposal text against what the salesperson typed.
 * "block"   = must be corrected before approval.
 * "confirm" = a person must confirm this exact sentence.
 * These rules catch numbers, terms and known risky wording. They cannot judge meaning:
 * an invented statement without a number still needs a human reader.
 */
export interface Flag { id: string; section: string; kind: string; severity: 'block' | 'confirm'; message: string; excerpt: string }

const CUR = 'USD|GBP|EUR|NGN|THB|AUD|CAD|ZAR|KES|GHS|INR|JPY|SGD|AED';
const SYM = '(?:US|AU?|CA?|S|HK)?\\$|£|€|₦|¥|฿|₹|₵';
const NAMES = 'dollars?|pounds?|euros?|naira|baht|rand|shillings?|cedis?|bucks|grand';
const WORD = 'zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million';
const WORDS = `(?:${WORD})(?:[\\s-]+(?:and[\\s-]+)?(?:${WORD}))*`;
const NUM = '\\d+(?:[,.\\s]\\d{3})*(?:\\.\\d+)?';
const MULT = '(?:\\s?(?:k|m|thousand|million)\\b)?';

const VAL: Record<string, number> = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
function wordsToNumber(s: string): number {
  let total = 0, cur = 0;
  for (const w of s.toLowerCase().split(/[\s-]+/)) {
    if (w in VAL) cur += VAL[w];
    else if (w === 'hundred') cur = (cur || 1) * 100;
    else if (w === 'thousand') { total += (cur || 1) * 1000; cur = 0; }
    else if (w === 'million') { total += (cur || 1) * 1e6; cur = 0; }
  }
  return total + cur;
}
function toNumber(raw: string): number {
  const s = raw.toLowerCase();
  const d = s.match(/\d[\d,.\s]*/);
  const grand = /\bgrand\b/.test(s) ? 1000 : 1;
  if (!d) { const w = s.match(new RegExp(WORDS, 'i')); return w ? wordsToNumber(w[0]) * grand : NaN; }
  let v = Number(d[0].trim().replace(/[,\s]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(/\.$/, ''));
  if (/\d\s?(k|thousand)\b/.test(s)) v *= 1e3;
  if (/\d\s?(m|million)\b/.test(s)) v *= 1e6;
  return v * grand;
}

const MONEY = new RegExp(
  `(?:(?:${SYM})\\s?|\\b(?:${CUR})\\s?)${NUM}${MULT}|\\b${NUM}${MULT}\\s?(?:(?:${CUR})\\b|(?:(?:US|Australian|Canadian)\\s)?(?:${NAMES})\\b|[£€₦฿₹₵$])|\\b${WORDS}\\s(?:(?:US|Australian|Canadian)\\s)?(?:${NAMES}|${CUR})\\b|\\b\\d+(?:\\.\\d+)?k\\b`, 'gi');
// The interval written straight after an amount: "$6,000 per month", "6,000/month", "6,000 annually".
const AFTER_AMOUNT = /^\s*(?:\/\s?|(?:per|a|an|each|every)\s+)(?:hour|hr|day|week|wk|month|mth|quarter|year|annum)\b|^\s*(?:hourly|daily|weekly|monthly|quarterly|yearly|annually|p\.?\s?a\.?(?=\W|$)|p\.?\s?m\.?(?=\W|$))/i;
const BIG = /\b\d{1,3}(?:,\d{3})+\b|\b\d{4,}\b/g;
const PRICE_WORD = /\b(fee|fees|price[ds]?|pricing|cost|costs|charge[ds]?|quote[ds]?|quotation|budget|invest(?:ment)?|pay(?:ment|able)?|invoice total|subscription|retainer|rate)\b/i;
const OUR_PRICE = /\b(our|the|this|total|one-time|project|fixed|monthly|annual|final|agreed|your)\s+(?:\w+\s+){0,2}(fee|price|cost|quote|quotation|charge|investment|subscription|retainer|rate|payment)\b|\bwe(?:'ll| will| would)?\s+charge\b|\bpriced at\b|\byou(?:'ll| will| would)?\s+pay\b/i;
const DURATION = new RegExp(`\\b(\\d+(?:\\.\\d+)?|${WORDS})(?:\\s?(?:-|–|to|or)\\s?(\\d+|${WORDS}))?[\\s-]*(?:business\\s|working\\s|calendar\\s|full\\s)?(minute|hour|hr|day|week|wk|fortnight|month|mth|quarter|year)s?\\b`, 'gi');
const FREQ = /\b(?:(?:each|every|per|an?)\s+(?:single\s+)?(minute|hour|hr|day|week|wk|month|mth|quarter|year)|(hourly|daily|weekly|monthly|quarterly|yearly|annually))\b/gi;
const PCT = new RegExp(`\\b(${NUM}|${WORDS})\\s?(?:%|percent\\b|per cent\\b)`, 'gi');
const DATE = /\b(?:\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:january|february|march|april|may|june|july|august|september|october|november|december)|(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2}(?:st|nd|rd|th)?)(?:,?\s+\d{4})?\b|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/gi;
const RECURRING = /\b(?:monthly|weekly|annual|yearly|quarterly|recurring|ongoing)\s+(?:\w+\s+)?(?:subscription|fee|payment|charge|retainer|billing|price|cost|rate|instal?ments?)\b|\b(?:per|a|each|every)\s+month\b(?=[^.]*\b(?:fee|price|pay|charge|subscription)\b)|\bsubscription (?:fee|price|plan)\b|\brolling\s+(?:\w+\s+)?(?:plan|contract|agreement|basis|subscription)\b|\b(?:monthly|annual|yearly)\s+(?:plan|contract|membership)\b/i;
const BILLED = /\b(?:you(?:'ll| will| would)(?: be)?|you are|you're|we(?:'ll| will| would)?)\s+(?:pay|bill(?:ed)?|charged?|invoiced?)\b[^.]*\b(?:(?:per|a|each|every)\s+(?:week|wk|month|mth|quarter|year)|weekly|monthly|quarterly|yearly|annually)\b/i;
const HOURLY = /\b(?:hourly|daily|day)\s+(?:rate|fee|charge)\b|\bper (?:hour|hr)\b/i;
const BILLED_WORD = /\b(?:bill(?:ed)?|invoiced?)\b/i;
const ONETIME = /\b(?:one-time|one-off|single|fixed)\s+(?:\w+\s+)?(?:fee|payment|charge|price|cost)\b/i;
// "monthly cost report" and "daily rate of orders" describe the client's work, not our fee.
const NOT_A_FEE = /^\s+(?:reports?|data|analysis|reconciliations?|records?|pages?|screens?|forms?|tracking|summar(?:y|ies)|dashboards?|systems?|portals?|links?|reminders?|lists?|files?|processing|buttons?|alerts?|options?|methods?)\b/i;
const RATE_OF = /(?:rate|\b(?:monthly|annual|yearly) plan)$/i;
// Lengths without a number: "within a fortnight", "a couple of weeks", "takes a month".
const LOOSE = /\b(?:(a couple of|a few|several|half an?)\s+(hour|hr|day|week|wk|fortnight|month|mth|year)s?|(?:in|within|takes?|lasts?|under|about|around|only|than|just)\s+(an?|one)\s+(hour|hr|day|week|wk|fortnight|month|mth|year)|(a)\s+(fortnight))\b/gi;
const OUR_WORK = /\b(?:deliver\w*|finish\w*|complet\w*|ready|live|launch\w*|done|project|build|we will|we'll|implementation|set ?up|up and running|wrap\w*|new (?:system|workflow|app))\b/i;
const DEADLINE = /\b(?:[Bb]y|[Bb]efore|[Uu]ntil|[Oo]n|[Ii]n|[Ff]rom|[Tt]his|[Nn]ext|[Ee]arly|[Mm]id|[Ll]ate)[\s-]+(?:the\s+)?(?:(?:end|start|middle)\s+of\s+)?(?:next\s+)?(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day|January|February|March|April|May|June|July|August|September|October|November|December|Q[1-4]|Christmas|Easter|[Nn]ew [Yy]ear|tomorrow|week|month|quarter|year)\b|\btomorrow\b/g;
const PLAIN = new RegExp(`\\b${NUM}(?:\\s?(?:k|m|thousand|million)\\b)?|\\b${WORDS}\\b`, 'gi');
const KNOWN = /^(?:Koya|Talent|I|AI|API|PDF|CSV|FAQ|CRM|ID|URL|(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)days?|January|February|March|April|May|June|July|August|September|October|November|December|Q[1-4])$/;
// A sentence about when we deliver, not about the client's own work.
const OUR_DELIVERY = /\b(?:deliver\w*|ready|launch\w*|(?:go|goes|going|be|is) live|up and running|wrap\w* up|turnaround|set ?up|install\w*|new (?:system|workflow|app))\b|\b(?:we|project|build|work|system|workflow|implementation)\b[^.]*\b(?:finish\w*|complet\w*|done|takes?|lasts?)\b/i;
// "It costs six thousand": a price with no currency.
const BARE_PRICE = new RegExp(`\\b(?:costs?|charge(?: you)?|pay|(?:fee|price|total|cost) (?:is|of|will be|comes to))\\s+(?:(?:about|around|only|just|roughly)\\s+)?(${NUM}|${WORDS})`, 'gi');
const PRICE_TAIL = /^\s*(?:[^\sa-z%]|$|(?:in|for|per|a|an|to|and|or|if|as|at|on|by|of|total|only|plus|altogether|overall|each|every|once|upfront|monthly|weekly|with|from|over|when|before|after)\b)/i;
// Part of the payment, not a second price.
const PART_PAYMENT = /\b(?:deposit|instal?ments?|up-?front|up front|in advance|half|first payment|final payment|balance|remaining|remainder|milestones?|percent)\b|%/i;
const PAYMENT_TIME = /\b(?:pay(?:ment|able)?|paid|invoices?d?|due|valid|refund\w*)\b/i;
// One stage of the work, not the whole delivery.
const STAGE = /\b(?:phase|stage|step|milestone|sprint|weeks?\s+\d+|first|second|third|initial|design|discovery|planning|training|testing|pilot|trial|kick-?off)\b/i;
const THE_CALL = /\b(?:sp(?:o|ea)k(?:e|en|ing)?|call(?:ed)?|talk(?:ed|ing)?|met|meeting|conversation|discuss\w*)\b/i;
const RISKY: [RegExp, string][] = [
  [/\bguarantee[ds]?\b|\b100% (?:accurate|secure|uptime)\b/i, 'This promises a guaranteed result. Was that agreed?'],
  [/\bwe(?:'ve| have)\s+(?:\w+\s+)?(?:built|helped|delivered|worked|completed|done)\b|\bour (?:other |past |previous |existing )?(?:clients|customers)\b|\btrusted by\b|\byears of experience\b/i, 'This is a claim about our experience. Is it true, and can we prove it?'],
  [/\b(?:twice|doubl(?:e[ds]?|ing)(?!-)|tripl(?:e[ds]?|ing)|halve[ds]?|half the|times (?:faster|more|fewer|less|better))\b/i, 'This promises a measured improvement. Was that agreed?'],
  [/\b(?:liab(?:le|ility|ilities)|indemni\w+|warrant(?:y|ies)|compensat\w+|legally responsible)\b/i, 'This is a legal promise. Was it agreed, and has someone with authority approved it?'],
  [/\byou\s+(?:do not|don't|will not|won't|never)\s+(?:have to\s+|need to\s+)?(?:pay|owe)\b|\byou(?:'ll| will)?\s+(?:pay|owe)\s+nothing\b|\bnot (?:satisfied|happy)\b/i, 'This says when the client does not have to pay. Was that agreed?'],
  [/\b(?:source code|intellectual property|copyright|ownership)\b|\byou(?:'ll| will)? own\b/i, 'This says who owns the work. Was that agreed?'],
  [/\b(?:support|maintenance|maintain|help)\b[^.]*\b(?:after|following|post)[\s-]+(?:the\s+)?(?:launch|go-?live|going live|delivery|handover|project)\b|\b(?:ongoing|post-launch) (?:support|maintenance)\b|\baftercare\b/i, 'This offers support after delivery. Was that agreed?'],
  [/\bas (?:soon|quickly|fast) as (?:possible|we can)\b|\basap\b|\bin no time\b/i, 'This is a vague promise about time. Should it say the agreed period instead?'],
  [/\b(?:never|always|no more|eliminat\w+|error-free)\b/i, 'This is an absolute promise. Can we keep it every time?'],
  [/\b(?:fee|price|cost)\s+(?:also\s+)?(?:covers?|includes?)\b/i, 'This says what the price includes. Was that agreed?'],
  [/\bhalf\b[^.]*\bhalf\b|\b(?:paid|pay|payable|payments?)\b[^.]*\b(?:in advance|on delivery|up front|parts|stages|milestones?)\b/i, 'This mentions a payment arrangement. Does it match the confirmed price terms?'],
  [/\bfree (?:support|training|maintenance|updates?|hosting|setup|trial|consultation|revisions?|changes)\b|\b(?:free of charge|at no (?:extra |additional )?cost|for free|complimentary)\b/i, 'This offers something for free. Was that agreed?'],
  [/\b(?:discount|refund|money-back|waive[ds]?)\b/i, 'This mentions a discount or refund. Was that agreed?'],
  [/\b(?:subscription|retainer|instal?ments?|deposit|upfront)\b/i, 'This mentions a payment arrangement. Does it match the confirmed price terms?'],
  [/\bbudget\b/i, "This mentions a budget. The client's budget is usually private."],
  [/\b(?:unlimited|lifetime|24\/7|round-the-clock)\b/i, 'This is an open-ended promise. Was it agreed?'],
];

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
const sentences = (text: string) => text.split(/\n+/).flatMap((l) => l.split(/(?<=[.!?])\s+(?=[A-Z"“])/)).map(norm).filter(Boolean);
const uniq = <T,>(a: T[]) => [...new Set(a)];
const moneyIn = (s: string) => uniq((s.match(MONEY) ?? []).map(norm));

interface Money { text: string; value: number; currency: string[] | null }
/** "$" and "dollars" can mean several currencies. null means no currency was written. */
function currencyOf(m: string): string[] | null {
  const s = m.toUpperCase();
  const code = s.match(new RegExp(`(?:^|[^A-Z])(${CUR})(?![A-Z])`))?.[1];
  if (code) return [code];
  if (/US\$|US DOLLAR/.test(s)) return ['USD'];
  if (/AU?\$|AUSTRALIAN/.test(s)) return ['AUD'];
  if (/CA?\$|CANADIAN/.test(s)) return ['CAD'];
  if (/HK\$/.test(s)) return ['HKD'];
  if (/S\$/.test(s)) return ['SGD'];
  if (/\$|DOLLAR|BUCKS/.test(s)) return ['USD', 'AUD', 'CAD', 'SGD', 'HKD'];
  const by: [RegExp, string][] = [[/£|POUND/, 'GBP'], [/€|EURO/, 'EUR'], [/₦|NAIRA/, 'NGN'], [/฿|BAHT/, 'THB'], [/RAND/, 'ZAR'], [/SHILLING/, 'KES'], [/₵|CEDI/, 'GHS'], [/₹/, 'INR'], [/¥/, 'JPY']];
  const hit = by.find(([re]) => re.test(s));
  return hit ? [hit[1]] : null;
}
const numbersIn = (t: string) => (t.match(PLAIN) ?? []).map(toNumber);
/** Every amount in the private budget field: "$10,000", "10k", "ten thousand", and both ends of "8-10k". Also used to keep them away from the writer. */
export function budgetAmounts(raw: string): number[] {
  const t = plainWidth(raw);
  const shared = [...t.matchAll(/(\d+(?:\.\d+)?)\s?(?:-|–|—|to|and)\s?[$£€₦฿₹₵¥]?\s?\d+(?:\.\d+)?\s?(k|thousand|m|million)\b/gi)].map((m) => Number(m[1]) * (/^m/i.test(m[2]) ? 1e6 : 1e3));
  return uniq([...moneyIn(t).map(toNumber), ...numbersIn(t), ...shared]).filter((v) => v > 0);
}
const asMoney = (text: string): Money => ({ text, value: toNumber(text), currency: currencyOf(text) });
const sameCurrency = (a: string[] | null, b: string[] | null) => !a || !b || a.some((c) => b.includes(c));

/** The billing interval in a piece of text. "repeat" = repeating, but it does not say how often. */
function intervalOf(t: string): string | null {
  const s = t.toLowerCase();
  if (/hour|\bhr\b/.test(s)) return 'hour';
  if (/\b(?:daily|day)\b/.test(s)) return 'day';
  if (/week|\bwk\b/.test(s)) return 'week';
  if (/month|\bmth\b|\bp\.?\s?m\b/.test(s)) return 'month';
  if (/quarter/.test(s)) return 'quarter';
  if (/annual|year|annum|\bp\.?\s?a\b/.test(s)) return 'year';
  if (/subscription|retainer|recurring|ongoing|rolling/.test(s)) return 'repeat';
  if (/one-time|one-off|single|fixed/.test(s)) return 'once';
  return null;
}
const BASIS: Record<string, string[]> = { one_time: ['once'], monthly: ['month', 'repeat'], hourly: ['hour'] };
/** wk, hr and mth are the same units as week, hour and month. */
const unitOf = (u: string) => ({ hr: 'hour', wk: 'week', mth: 'month' }[u.toLowerCase()] ?? u.toLowerCase());
const perWord = (w: string) => ({ hourly: 'hour', daily: 'day', weekly: 'week', monthly: 'month', quarterly: 'quarter', yearly: 'year', annually: 'year' }[w] ?? unitOf(w));

interface Dur { text: string; min: number; max: number; unit: string }
/** Same length, same unit: 28 days = 4 weeks, 1 fortnight = 2 weeks. Working days stay separate: they depend on the calendar. */
function standard(d: Dur): Dur {
  const to = (unit: string, by: number): Dur => ({ ...d, unit, min: d.min * by, max: d.max * by });
  if (d.unit === 'fortnight') return to('week', 2);
  if (d.unit === 'year') return to('month', 12);
  if (d.unit === 'day') {
    if (/\b(?:business|working)\b/i.test(d.text)) return { ...d, unit: 'working day' };
    if (d.min % 7 === 0 && d.max % 7 === 0) return to('week', 1 / 7);
  }
  return d;
}
function looseDurations(s: string): Dur[] {
  return [...s.matchAll(LOOSE)].map((m) => {
    const size = (m[1] ?? 'a').toLowerCase();
    const v = size === 'a couple of' ? 2 : size.startsWith('half') ? 0.5 : size === 'a' ? 1 : NaN;
    return standard({ text: norm(m[0]), min: v, max: v, unit: unitOf(m[2] ?? m[4] ?? m[6]) });
  });
}
function durations(s: string): Dur[] {
  return [...s.matchAll(DURATION)].map((m) => {
    const min = toNumber(m[1]);
    return standard({ text: norm(m[0]), min, max: m[2] ? toNumber(m[2]) : min, unit: unitOf(m[3]) });
  });
}
const same = (a: Dur, b: Dur) => a.unit === b.unit && a.min === b.min && a.max === b.max;

const inDays = (d: Dur) => d.max * ({ minute: 1 / 1440, hour: 1 / 24, day: 1, 'working day': 7 / 5, week: 7, month: 30.4, quarter: 91 }[d.unit] ?? 1);
/** 20 working days is usually four weeks, so a person decides. 28 working days is not. */
const nearlySame = (a: Dur, b: Dur) => a.unit === 'working day' && b.unit === 'week' && a.min === b.min * 5 && a.max === b.max * 5;

/** True if the text names the real date of the call, with or without the year. */
function isCallDate(text: string, iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  if (text === iso) return true;
  const [y, m, d] = iso.split('-').map(Number);
  const month = new Date(Date.UTC(2000, m - 1, 1)).toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' }).toLowerCase();
  const nums = (text.match(/\d+/g) ?? []).map(Number);
  return text.toLowerCase().includes(month) && nums[0] === d && (nums.length === 1 || nums[1] === y);
}

export function flag(section: string, kind: string, severity: Flag['severity'], message: string, excerpt: string, key = ''): Flag {
  // The message is part of the id. It names the confirmed terms, so when they change, an old confirmation no longer counts.
  const id = createHash('sha256').update([section, kind, key, excerpt, message].join('|')).digest('hex').slice(0, 16);
  return { id, section, kind, severity, message, excerpt };
}

/** Full-width characters such as "＄１０" become "$10", so they cannot slip past the rules. */
const plainWidth = (t: string) => t.replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0)).replace(/\uFFE1/g, '£').replace(/\uFFE5/g, '¥').replace(/\u3000/g, ' ');
const plainAll = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' ? plainWidth(v) : v])) as T;

/** The places the client will read that still contain "[left out]". */
export const leftOut = (i: Intake, s: Sections) => clientTexts(i, s).filter(([, , text]) => isLeftOut(plainWidth(text)));
/** Everything a person typed or accepted that is printed for the client. */
const clientTexts = (i: Intake, s: Sections): [string, string, string][] => [['general', 'the client name', i.client_name], ['general', 'the company name', i.company_name], ['general', 'the salesperson name', i.salesperson_name],
  ...SECTIONS.map((k): [string, string, string] => [k, 'this section', s[k] ?? '']), ['timeline', 'the timeline note', i.timeline_notes], ['pricing', 'the pricing note', i.pricing_notes]];

/** `about` says what each question was asked about. `quotes` are the parts of the material the writer says it used. */
export function checkProposal(rawIntake: Intake, rawSections: Sections, questions: string[] = [], more: { about?: Record<string, string>; quotes?: { quote: string; verified: boolean }[] } = {}): Flag[] {
  const i = plainAll(rawIntake), s = plainAll(rawSections);
  const out: Flag[] = [];
  // The salesperson's own answers. The supporting material may come from anyone, so a fact that is only there needs a person.
  const own = [i.client_needs_summary, i.project_scope, i.exclusions, i.goals_and_objectives, i.recommended_services, i.timeline_notes, i.pricing_notes].join('\n');
  const typed = `${own}\n${i.supporting_material}`;
  const typedLow = norm(typed).toLowerCase(), ownLow = norm(own).toLowerCase();
  const onlyMaterial = (what: string) => `The only source for "${what}" is the supporting material, not the salesperson's own answers. Is it true, and was it agreed?`;
  // A note is never used as proof of itself.
  const typedWithoutNotes = norm([i.client_needs_summary, i.project_scope, i.exclusions, i.goals_and_objectives, i.recommended_services, i.supporting_material].join('\n')).toLowerCase();
  const ownNumbers = numbersIn([own, i.company_name, i.client_name, i.date_of_call].join('\n')), materialNumbers = numbersIn(i.supporting_material);
  const typedNames = [typed, i.company_name, i.client_name, i.salesperson_name, i.supporting_name].join('\n').toLowerCase();
  /** "1,200 products" or "10k emails", with no currency and typed in exactly these words, is a count and not a price. */
  const isTypedCount = (line: string, m: string, source: string) => {
    if (!/^\d[\d,.\s]*k?$/i.test(m)) return false;
    const next = line.slice(line.indexOf(m) + m.length).match(/^\s+([a-z]{4,})\b/i)?.[1].toLowerCase();
    return !!next && !/^(?:with|plus|only|total|over|from|each|paid|upfront|dollars?|pounds?|euros?|naira|baht)$/.test(next) && source.includes(`${m.toLowerCase()} ${next}`);
  };
  const typedMoney = moneyIn(typed).map(asMoney);
  const typedDur = durations(typed), ownDur = durations(own);
  const freqIn = (t: string) => [...t.matchAll(FREQ)].map((m) => perWord((m[1] ?? m[2]).toLowerCase()));
  const typedFreq = freqIn(typed), ownFreq = freqIn(own);
  const pctIn = (t: string) => [...t.matchAll(PCT)].map((m) => toNumber(m[1]));
  const typedPct = pctIn(typed), ownPct = pctIn(own);
  const datesIn = (t: string) => (t.match(DATE) ?? []).map((d) => norm(d).toLowerCase());
  const typedDates = datesIn(typed), ownDates = datesIn(own);
  const budget = budgetAmounts(i.private_budget).filter((v) => v >= 100);
  // An older proposal may still hold amounts from before "Not agreed yet" was chosen. They are not terms.
  const fees = (i.pricing_status === 'agreed' ? [i.fee_min, i.fee_max] : []).filter((v): v is number => !!v);
  const priced = i.pricing_status === 'agreed' && !!i.fee_min;
  const ours = i.currency ? [i.currency as string] : null;
  /** The confirmed fee: right number and right currency. A range must be given in full. */
  const isFee = (m: Money, all: Money[]) => priced && sameCurrency(m.currency, ours) && fees.includes(m.value) && fees.every((f) => all.some((x) => x.value === f));
  const agreed: Dur | null = i.timeline_status === 'agreed' && i.timeline_min && i.timeline_unit
    ? standard({ text: '', min: i.timeline_min, max: i.timeline_max && i.timeline_max > i.timeline_min ? i.timeline_max : i.timeline_min, unit: i.timeline_unit.replace(/s$/, '') }) : null;

  /** Billing intervals in a sentence that contradict the confirmed basis. */
  const billing = (line: string, amounts: string[]) => {
    const rate = [RECURRING, HOURLY, ONETIME].flatMap((re) => { const m = re.exec(line); return m ? [{ text: m[0], rest: line.slice(m.index + m[0].length), invoiced: false }] : []; });
    // "monthly cost report" and "daily rate of orders" describe the client's work.
    const clientWork = rate.length > 0 && !BILLED.test(line) && !amounts.length && (NOT_A_FEE.test(rate[0].rest) || (RATE_OF.test(rate[0].text) && /^\s+of\s+[a-z]/.test(rate[0].rest)));
    const billed = BILLED.exec(line);
    if (billed) rate.push({ text: billed[0].match(FREQ)?.at(-1) ?? '', rest: '', invoiced: BILLED_WORD.test(billed[0]) });
    for (const m of amounts) { const after = line.slice(line.indexOf(m) + m.length).match(AFTER_AMOUNT); if (after) rate.push({ text: after[0], rest: '', invoiced: false }); }
    const wrong = rate.filter((r) => { const u = intervalOf(r.text); return u !== null && !(priced && (BASIS[i.fee_basis] ?? []).includes(u)); });
    // An hourly rate may still be invoiced every month.
    const onlyInvoicing = priced && i.fee_basis === 'hourly' && wrong.length > 0 && wrong.every((r) => r.invoiced);
    return { clientWork, wrong: wrong.length > 0, onlyInvoicing };
  };

  const areas: { key: string; title: string; text: string; note: boolean }[] = [
    ...SECTIONS.map((k) => ({ key: k as string, title: SECTION_TITLES[k], text: s[k] ?? '', note: false })),
    { key: 'timeline', title: 'Timeline note', text: i.timeline_notes, note: true },
    { key: 'pricing', title: 'Pricing note', text: i.pricing_notes, note: true },
  ];

  // A whole sentence from the supporting material may be an instruction or a private remark, so a person decides if the client may read it.
  const simple = (t: string) => ` ${t.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim()} `;
  const source = uniq([...pieces(rawIntake.supporting_material), ...(more.quotes ?? []).filter((x) => x.verified).map((x) => x.quote)]).filter((l) => simple(l).trim().length >= 12 && simple(l).trim().includes(' '));
  /** The copied parts of a section. A quote and a sentence often overlap, so only the longest text counts. */
  const copiedIn = Object.fromEntries(SECTIONS.map((k) => {
    const text = simple(rawSections[k] ?? ''), found = source.filter((l) => text.includes(simple(l)));
    return [k, found.filter((l, n) => !found.some((x, m) => m !== n && simple(x).includes(simple(l)) && (simple(x) !== simple(l) || m < n))).map((l) => ({ text: l, inside: [] as string[] }))];
  }));
  /** True if the copied text already asks about this number. If the sentence says more than the copied part, the question is then about the whole sentence. */
  const askedAsCopy = (k: string, line: string, m: string) => {
    const all = copiedIn[k] ?? [], l = simple(line);
    if (all.some((c) => simple(c.text).includes(l))) return true;
    const part = all.filter((c) => l.includes(simple(c.text)) && simple(c.text).includes(simple(m)));
    if (!part.length || part.reduce((t, c) => t.replaceAll(simple(c.text), ' | '), l).includes(simple(m))) return false;
    for (const c of part) if (!c.inside.includes(line)) c.inside.push(line);
    return true;
  };

  for (const a of areas) {
    if (!a.note && !a.text.trim()) { out.push(flag(a.key, 'empty', 'block', `${a.title} is empty.`, '')); continue; }
    for (const line of sentences(a.text)) {
      if (/\{\{.*?\}\}|\[[A-Z_ ]{3,}\]|\b(?:TBC|TBD|TBA|lorem ipsum)\b/.test(line)) out.push(flag(a.key, 'placeholder', 'block', 'A placeholder was left in the text.', line));

      const amounts = moneyIn(line);
      if (PRICE_WORD.test(line)) for (const b of line.match(BIG) ?? []) if (!/^(19|20)\d\d$/.test(b) && !amounts.some((x) => x.includes(b))) amounts.push(b);
      for (const m of line.matchAll(BARE_PRICE)) {
        const n = norm(m[1]), v = toNumber(n), rest = line.slice(m.index + m[0].length);
        if (v >= 100 && !/^(19|20)\d\d$/.test(n) && PRICE_TAIL.test(rest) && !amounts.some((x) => x.includes(n))) amounts.push(n);
      }
      // The private budget is blocked even with no currency and no price word.
      for (const b of (line.match(PLAIN) ?? []).map(norm)) if (budget.includes(toNumber(b)) && !amounts.some((x) => x.includes(b))) amounts.push(b);
      for (const m of amounts) {
        const v = toNumber(m);
        const money = asMoney(m);
        if (isTypedCount(line, m, a.note ? typedWithoutNotes : typedLow)) { if (!a.note) out.push(flag(a.key, 'amount', 'confirm', `${m} appears here as a count. Is it used correctly?`, line, m)); continue; }
        if (budget.includes(v) && !fees.includes(v)) out.push(flag(a.key, 'private_budget', 'block', `${m} is the client's private budget. It must not appear in the proposal.`, line, m));
        else if (a.note && a.key === 'pricing') {
          if (isFee(money, amounts.map(asMoney))) continue;
          const part = priced && PART_PAYMENT.test(line) && sameCurrency(money.currency, ours) && v < Math.max(...fees);
          if (part) out.push(flag(a.key, 'payment_note', 'confirm', `The note mentions ${m}. The confirmed terms say ${feeTerm(i).value}. Do they fit together?`, line, m));
          // Any other amount in the pricing note would be a second price for the client to see.
          else out.push(flag(a.key, 'price_conflict', 'block', priced ? `The note says ${m}. The confirmed terms say ${feeTerm(i).value}. The client must not see two prices.` : `The note gives a price (${m}), but no price is confirmed.`, line, m));
        }
        else if (OUR_PRICE.test(line)) out.push(flag(a.key, 'price_in_text', 'block', `${m} is written as a price here. The price may only appear in the Pricing section, from the confirmed terms (${feeTerm(i).value}).`, line, m));
        else if (!typedMoney.some((x) => x.value === v && sameCurrency(x.currency, money.currency))) out.push(flag(a.key, 'invented_amount', 'block', `${m} does not appear in anything the salesperson entered.`, line, m));
        else out.push(flag(a.key, 'amount', 'confirm', `${m} appears here. Is it used correctly, and may the client see it?`, line, m));
      }

      const bill = billing(line, amounts);
      if (bill.clientWork) out.push(flag(a.key, 'fee_basis', 'confirm', "This sounds like a fee. Is it about the client's work and not our price?", line));
      else if (bill.onlyInvoicing) out.push(flag(a.key, 'fee_basis', 'confirm', `This says how often we invoice. The confirmed terms say: ${feeTerm(i).label}, ${feeTerm(i).value}. Do they fit together?`, line));
      else if (bill.wrong) out.push(flag(a.key, 'fee_basis', 'block', `This describes a different kind of payment. The confirmed terms say: ${feeTerm(i).label}, ${feeTerm(i).value}.`, line));

      const loose = looseDurations(line);
      if (a.note) {
        const exact = durations(line).filter((d) => !loose.some((x) => x.text.includes(d.text)));
        for (const d of [...loose, ...exact]) {
          if (agreed && same(d, agreed)) continue;
          const bare = line.replace(d.text, '').replace(/\W/g, '') === '';
          const stage = STAGE.test(line), promise = bare || OUR_DELIVERY.test(line) || OUR_WORK.test(line);
          const tooLong = !!agreed && inDays(d) > inDays(agreed) * 1.1;
          const block = !PAYMENT_TIME.test(line) && !(agreed && nearlySame(d, agreed)) && (stage ? tooLong : promise);
          out.push(flag(a.key, 'duration', block ? 'block' : 'confirm', block ? `The note says "${d.text}". The confirmed delivery period is ${timelineTerm(i).value}. The client must not see two periods.` : `The note says "${d.text}". The confirmed delivery period is ${timelineTerm(i).value}. Do they fit together?`, line, d.text));
        }
      }
      for (const d of a.note ? [] : loose) {
        if (agreed && same(d, agreed)) continue;
        const known = typedLow.includes(d.text.toLowerCase());
        if (known && d.unit === 'hour' && !OUR_DELIVERY.test(line)) {
          if (!ownLow.includes(d.text.toLowerCase()) && !askedAsCopy(a.key, line, d.text)) out.push(flag(a.key, 'duration', 'confirm', onlyMaterial(d.text), line, d.text));
          continue;
        }
        out.push(flag(a.key, 'duration', OUR_WORK.test(line) && !known ? 'block' : 'confirm', `"${d.text}" is not the confirmed delivery period (${timelineTerm(i).value}). Is it about the client's work, or about our delivery?`, line, d.text));
      }
      for (const d of a.note ? [] : durations(line)) {
        if (agreed && same(d, agreed)) continue;
        if (/^one day$/i.test(d.text) && /^one day,? (?:you|we)\b/i.test(line)) continue;
        if (loose.some((x) => x.text.includes(d.text))) continue;
        if (agreed && nearlySame(d, agreed)) { out.push(flag(a.key, 'duration', 'confirm', `"${d.text}" may differ from ${timelineTerm(i).value} if there are holidays. Is it right?`, line, d.text)); continue; }
        const known = typedDur.some((x) => same(x, d));
        // Typed minutes and hours describe the client's work or a session, unless the sentence is about our delivery.
        if (known && /^(?:minute|hour)$/.test(d.unit) && !OUR_DELIVERY.test(line)) {
          if (!ownDur.some((x) => same(x, d)) && !askedAsCopy(a.key, line, d.text)) out.push(flag(a.key, 'duration', 'confirm', onlyMaterial(d.text), line, d.text));
          continue;
        }
        if (known) out.push(flag(a.key, 'duration', 'confirm', `"${d.text}" comes from the inputs, but it is not the agreed delivery period (${timelineTerm(i).value}). Is it used correctly?`, line, d.text));
        else out.push(flag(a.key, 'duration', 'block', `"${d.text}" does not match the confirmed delivery period (${timelineTerm(i).value}) or anything the salesperson entered.`, line, d.text));
      }
      if (!a.note) for (const m of line.matchAll(FREQ)) {
        const u = perWord((m[1] ?? m[2]).toLowerCase());
        if (!ownFreq.includes(u)) out.push(flag(a.key, 'frequency', 'confirm', typedFreq.includes(u) ? onlyMaterial(m[0]) : `"${m[0]}" was not in the inputs. Is it true?`, line, m[0].toLowerCase()));
      }
      // A percentage can be a fact or a promise, and code cannot tell which, so a person always decides. A note is confirmed as a whole.
      if (!a.note) for (const m of line.matchAll(PCT)) {
        const v = toNumber(m[1]), known = typedPct.includes(v);
        out.push(flag(a.key, 'percentage', known ? 'confirm' : 'block', !known ? `"${m[0]}" does not appear in anything the salesperson entered.` : ownPct.includes(v) ? `"${m[0]}" is in the answers. Does this sentence say what was agreed, and not more?` : onlyMaterial(m[0]), line, m[0]));
      }
      if (a.key === 'pricing' && /%|\bpercent\b|\b(?:VAT|tax(?:es)?|excludes?|excluding|not included|extra)\b/i.test(line)) out.push(flag(a.key, 'payment_note', 'confirm', `The note adds a condition to the price (${feeTerm(i).value}). Was that agreed?`, line));
      if (a.note) {
        for (const d of line.match(DATE) ?? []) out.push(flag(a.key, 'date', 'confirm', `The note gives a date (${norm(d)}). Does it fit the agreed delivery period (${timelineTerm(i).value})?`, line, norm(d)));
        for (const m of line.match(DEADLINE) ?? []) if (!line.match(DATE)) out.push(flag(a.key, 'deadline', 'confirm', `The note says "${norm(m)}". Does it fit the agreed delivery period (${timelineTerm(i).value})?`, line, m));
      }
      if (!a.note) for (const d of (line.match(DATE) ?? []).map(norm)) {
        if (ownDates.includes(d.toLowerCase()) || (isCallDate(d, i.date_of_call) && THE_CALL.test(line) && !OUR_DELIVERY.test(line))) continue;
        const known = typedDates.includes(d.toLowerCase());
        out.push(flag(a.key, 'date', known ? 'confirm' : 'block', known ? onlyMaterial(d) : `The date "${d}" does not appear in the notes the salesperson entered.`, line, d));
      }
      if (!a.note) {
        for (const m of line.match(DEADLINE) ?? []) if (!line.match(DATE) && !ownLow.includes(norm(m).toLowerCase())) out.push(flag(a.key, 'deadline', 'confirm', typedLow.includes(norm(m).toLowerCase()) ? onlyMaterial(norm(m)) : `"${norm(m)}" was not in the inputs. Was this time agreed?`, line, m));
        // Any other number written in digits, or ten and above in words, that nobody typed.
        const rest = [DURATION, PCT, DATE, MONEY].reduce((t, re) => t.replace(re, ' '), line.replace(/^\d+[.)]\s*/, ''));
        for (const m of (rest.match(PLAIN) ?? []).map(norm)) {
          const v = toNumber(m);
          if (!(/\d/.test(m) || v >= 10) || ownNumbers.includes(v) || amounts.includes(m)) continue;
          const known = materialNumbers.includes(v);
          if (!known || !askedAsCopy(a.key, line, m)) out.push(flag(a.key, 'number', 'confirm', known ? onlyMaterial(m) : `The number "${m}" was not in the inputs. Is it true?`, line, m));
        }
        const long = line.match(/\b[A-Za-z]{4,}\b/g) ?? [];
        if (long.filter((w) => /^[A-Z]/.test(w)).length * 2 < long.length)
          for (const m of uniq(line.match(/(?<=[a-z,;]\s)[A-Z][A-Za-z0-9]+/g) ?? [])) if (!KNOWN.test(m) && !typedNames.includes(m.toLowerCase())) out.push(flag(a.key, 'name', 'confirm', `"${m}" was not in the inputs. Is it a real system or company in this project?`, line, m));
      }
      for (const link of line.match(/https?:\/\/\S+|www\.\S+|[^\s@]+@[^\s@]+\.\w+/gi) ?? []) out.push(flag(a.key, 'link', 'confirm', `The text contains "${link}". Should the client see it?`, line, link));
      const already = out.some((f) => f.section === a.key && f.excerpt === line && f.severity === 'block');
      if (!already) for (const [re, msg] of RISKY) if (re.test(line)) { out.push(flag(a.key, 'wording', 'confirm', msg, line, msg)); break; }
    }
  }

  // The PDF would print other characters instead. Read from the text as typed, before any clean-up.
  for (const [section, where, text] of clientTexts(rawIntake, rawSections)) {
    const chars = unprintable(text);
    if (chars.length) out.push(flag(section, 'characters', 'block', `The PDF cannot print ${chars.length > 1 ? 'these characters' : 'this character'} in ${where}: ${chars.slice(0, 12).join(' ')}${chars.length > 12 ? ' and more' : ''}. Write it in Latin letters, or remove it.`, ''));
  }

  for (const [section, where, text] of leftOut(rawIntake, rawSections)) out.push(flag(section, 'left_out', 'block', `A private detail was removed from ${where}, and the mark "${LEFT_OUT}" stands in its place. Write this part again without the mark and without the private detail.`, sentences(plainWidth(text)).filter(isLeftOut).join(' ')));

  for (const k of SECTIONS) for (const c of copiedIn[k]) out.push(flag(k, 'copied', 'confirm', 'This sentence is copied word for word from the supporting material. May the client read it?', c.inside.join(' ') || c.text));

  // Notes are printed for the client. Code cannot understand every wording, so a person always compares them with the terms.
  const terms = `${feeTerm(i).label}: ${feeTerm(i).value}. ${timelineTerm(i).label}: ${timelineTerm(i).value}.`;
  for (const a of areas) if (a.note && a.text.trim()) out.push(flag(a.key, 'note_review', 'confirm', `The client will see this note. Does it agree with the confirmed terms? ${terms}`, a.text));

  // Anything in the supporting material about money or time that cannot be matched to the terms becomes a question.
  if (i.supporting_material) {
    const lines = sentences(i.supporting_material);
    const quote = (l: string) => `"${l.slice(0, 120)}"`;
    const price = uniq(lines.filter((l) => {
      const all = moneyIn(l), numbers = numbersIn(l), every = intervalOf(l);
      const aboutMoney = all.length > 0 || PRICE_WORD.test(l) || numbers.some((v) => fees.includes(v));
      const b = billing(l, all);
      // "The total is 9000": a price without a currency. Lengths of time, percentages and dates are not prices.
      const plainText = [DURATION, PCT, DATE].reduce((t, re) => t.replace(re, ' '), l);
      const noCurrency = !all.length && ([...plainText.matchAll(BARE_PRICE)].some((m) => toNumber(norm(m[1])) >= 10 && PRICE_TAIL.test(plainText.slice(m.index + m[0].length))) || (PRICE_WORD.test(plainText) && (plainText.match(PLAIN) ?? []).some((m) => /\d/.test(m) || toNumber(m) >= 10)));
      if (noCurrency) return true;
      return all.some((m) => !isFee(asMoney(m), all.map(asMoney))) || (b.wrong && !b.clientWork) || (aboutMoney && numbers.length > 0 && !sameCurrency(currencyOf(l), ours))
        || (numbers.some((v) => fees.includes(v)) && every !== null && !(BASIS[i.fee_basis] ?? []).includes(every));
    }).map(quote));
    if (price.length) out.push(flag('pricing', 'material_price', 'confirm', `The supporting material says ${price.slice(0, 4).join(' and ')}. The proposal will say ${feeTerm(i).label}, ${feeTerm(i).value}. Is that right?`, '', price.join()));
    const time = uniq(lines.filter((l) => [...durations(l), ...looseDurations(l)].some((d) => (!/^(?:minute|hour)$/.test(d.unit) || OUR_DELIVERY.test(l)) && !(agreed && same(d, agreed)))).map(quote));
    if (time.length) out.push(flag('timeline', 'material_time', 'confirm', `The supporting material says ${time.slice(0, 4).join(' and ')}. The proposal will say ${timelineTerm(i).value}. Is that right?`, '', time.join()));
  }
  for (const qn of questions) out.push(flag('general', 'question', 'confirm', `Question from the writer: ${qn}`, '', Object.hasOwn(more.about ?? {}, qn) ? `${qn}|${more.about![qn]}` : qn));
  const seen = new Set<string>();
  return out.filter((f) => !seen.has(f.id) && seen.add(f.id));
}
