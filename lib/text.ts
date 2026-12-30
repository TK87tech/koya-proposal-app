/** Splits a section into paragraphs and lists. The screen, the client page and the PDF all use this, so they show the same thing. */
export type Block = { type: 'text'; text: string } | { type: 'list'; items: { mark: string; text: string }[] };
/** Stands where a private detail was removed before the text went to the writer. It must never be printed. */
export const LEFT_OUT = '[left out]';
export const isLeftOut = (s: string) => /\[\s*left[\s-]*out\s*\]/i.test(s);
/** One way to split text, used by the simulated writer and by the check for copied sentences, so that neither can miss a piece the other sees. */
export const pieces = (s: string) => s.split(/\n+|(?<=[.!?;])\s+/).map((l) => l.replace(/^[-*•\s]+|[;\s]+$/g, '')).filter(Boolean);
const ITEM = /^\s*([-*•]|\d{1,2}[.)])\s+(.*)$/;

export function blocks(s: string): Block[] {
  const out: Block[] = [];
  let open = false; // An empty line starts a new paragraph.
  for (const line of s.replace(/\r\n?/g, '\n').split('\n')) {
    if (!line.trim()) { open = false; continue; }
    const m = line.match(ITEM), last = out.at(-1);
    if (m) {
      const item = { mark: /\d/.test(m[1]) ? m[1] : '•', text: m[2].trim() };
      if (last?.type === 'list') last.items.push(item); else out.push({ type: 'list', items: [item] });
      open = false;
    } else if (open && last?.type === 'text') last.text += `\n${line.trim()}`;
    else { out.push({ type: 'text', text: line.trim() }); open = true; }
  }
  return out;
}

/** Dates are written in the time zone of the sales team. */
export const showDate = (d: Date | string, time = false) => new Intl.DateTimeFormat('en-GB', {
  timeZone: process.env.APP_TIMEZONE || 'Africa/Lagos', day: 'numeric', month: time ? 'short' : 'long', year: 'numeric', ...(time ? { hour: '2-digit', minute: '2-digit' } : {}),
}).format(new Date(d));
