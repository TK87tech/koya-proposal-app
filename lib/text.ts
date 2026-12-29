/** Splits a section into paragraphs and lists. The screen, the client page and the PDF all use this, so they show the same thing. */
export type Block = { type: 'text'; text: string } | { type: 'list'; items: { mark: string; text: string }[] };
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
