import { Document, Font, Page, renderToBuffer, StyleSheet, Text, View } from '@react-pdf/renderer';
import type { ReactNode } from 'react';
import { FONTS, fontFile, printed } from './fonts';
import type { ClientProposal } from './proposals';
import type { Term } from './terms';
import { blocks, showDate } from './text';

Font.register({ family: 'Sans', fonts: [{ src: fontFile(FONTS.regular[0]) }, { src: fontFile(FONTS.bold[0]), fontWeight: 600 }] });
Font.register({ family: 'Spare', fonts: [{ src: fontFile(FONTS.regular[1]) }, { src: fontFile(FONTS.bold[1]), fontWeight: 600 }] });
// Words are never split, except one that is too long for a line, such as a link. Otherwise its end would leave the page.
Font.registerHyphenationCallback((word) => (word.length > 40 ? word.match(/.{1,20}/gsu)! : [word]));

const INK = '#101b30', MUTED = '#55627a', LINE = '#dfe4ec', ACCENT = '#1d4fd7';
// Set on each text, together with its size, never on the page or a box: there it is applied twice, and page numbers disappear.
const lineHeight = 1.5, body = { fontSize: 10.5, lineHeight };
const s = StyleSheet.create({
  page: { fontFamily: ['Sans', 'Spare'], fontSize: 10.5, color: INK, fontFeatureSettings: { liga: 0, clig: 0 }, paddingTop: 54, paddingBottom: 64, paddingHorizontal: 60 },
  brand: { fontWeight: 600, fontSize: 13, color: INK },
  title: { fontWeight: 600, fontSize: 25, lineHeight: 1.2, marginTop: 30, marginBottom: 12 },
  meta: { lineHeight, color: MUTED, fontSize: 9.5 },
  rule: { borderBottomWidth: 1, borderBottomColor: LINE, marginTop: 18, marginBottom: 4 },
  h2: { fontWeight: 600, fontSize: 14.5, lineHeight: 1.3, marginTop: 18, marginBottom: 6 },
  p: { ...body, marginBottom: 7 },
  item: { flexDirection: 'row', marginBottom: 4 },
  mark: { ...body, width: 16, color: ACCENT },
  itemText: { ...body, flex: 1 },
  plain: body,
  term: { backgroundColor: '#f3f6fb', borderRadius: 5, paddingHorizontal: 12, paddingVertical: 8, marginBottom: 8 },
  termValue: { fontWeight: 600, fontSize: 15, lineHeight: 1.35 },
  foot: { position: 'absolute', bottom: 28, left: 60, right: 60, flexDirection: 'row', justifyContent: 'space-between', color: MUTED, fontSize: 8.5 },
  mark2: { color: '#b3261e', fontWeight: 600, fontSize: 9.5, marginTop: 8 },
});

/** Shorter pieces stay together. Longer ones must continue on the next page, or their end would be lost. */
const SHORT = 500;
const Prose = ({ text }: { text: string }) => blocks(text).map((b, n) => b.type === 'text' ? <Text key={n} style={s.p}>{b.text}</Text>
  : <View key={n} style={{ marginBottom: 4 }}>{b.items.map((x, m) => <View key={m} style={s.item} wrap={x.text.length > SHORT}><Text style={s.mark}>{x.mark}</Text><Text style={s.itemText}>{x.text}</Text></View>)}</View>);
const Section = ({ title, children }: { title: string; children: ReactNode }) => <View><Text style={s.h2} minPresenceAhead={70}>{title}</Text>{children}</View>;
/** The heading and the term always stay together. A short note stays with them, a long one continues on the next page. */
function TermSection({ title, t }: { title: string; t: Term }) {
  const long = t.note.length > SHORT || t.note.split('\n').length > 8;
  return <View><View wrap={false}><Text style={s.h2}>{title}</Text><View style={s.term}><Text style={s.meta}>{t.label}</Text><Text style={s.termValue}>{t.value}</Text></View>{!long && <Prose text={t.note} />}</View>{long && <Prose text={t.note} />}</View>;
}

const printable = (p: ClientProposal): ClientProposal => ({
  ...p, company_name: printed(p.company_name), client_name: printed(p.client_name), salesperson_name: printed(p.salesperson_name),
  fee: { ...p.fee, note: printed(p.fee.note) }, timeline: { ...p.timeline, note: printed(p.timeline.note) },
  sections: Object.fromEntries(Object.entries(p.sections).map(([k, v]) => [k, printed(v)])) as ClientProposal['sections'],
});

/** Makes the client's document. `draft` marks a preview that is not approved, `label` is any other mark for the top. */
export async function makePdf(proposal: ClientProposal, draft = false, label = ''): Promise<Buffer> {
  const p = printable(proposal);
  const marks = [label, draft && 'Draft for internal review, not approved', p.simulated && 'Test copy, the text was written in simulated mode'].filter(Boolean).join('. ');
  return renderToBuffer(
    <Document title={`Proposal for ${p.company_name}`} author="Koya Talent" language="en">
      <Page size="A4" style={s.page}>
        <Text style={s.brand}>Koya Talent</Text>
        {marks ? <Text style={s.mark2}>{marks}.</Text> : null}
        <Text style={s.title}>Proposal for {p.company_name}</Text>
        <Text style={s.meta}>Prepared for {p.client_name}</Text>
        <Text style={s.meta}>Prepared by {p.salesperson_name}</Text>
        <Text style={s.meta}>Date: {showDate(p.prepared)}</Text>
        <View style={s.rule} />
        <Section title="1. Introduction"><Prose text={p.sections.introduction} /></Section>
        <Section title="2. Project scope"><Prose text={p.sections.scope} /></Section>
        <Section title="3. Recommended approach"><Prose text={p.sections.approach} /></Section>
        <Section title="4. Deliverables"><Prose text={p.sections.deliverables} /></Section>
        <TermSection title="5. Timeline" t={p.timeline} />
        <TermSection title="6. Pricing" t={p.fee} />
        <Section title="7. Next steps"><Prose text={p.sections.next_steps} /></Section>
        <View style={{ marginTop: 10 }} wrap={false}><Text style={s.plain}>Warm regards,</Text><Text style={{ ...body, fontWeight: 600, marginTop: 4 }}>{p.salesperson_name}</Text><Text style={s.plain}>Koya Talent</Text></View>
        <View style={s.foot} fixed><Text>{p.ref}, version {p.version}</Text><Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} /></View>
      </Page>
    </Document>);
}

/** Spaces and line breaks move when text is set in lines, so they are not compared. */
const solid = (t: string) => t.normalize('NFKC').replace(/[\s\p{Cf}]/gu, '');
/** A hyphen appears where a very long word is split, so dashes are not compared, except between two digits: "1-2 months" is not "12 months". */
const dashes = (t: string) => t.replace(/(?<=\d)\p{Pd}(?=\d)/gu, '\ue001').replace(/\p{Pd}/gu, '').replace(/\ue001/g, '-');
/** Marks where the PDF may add a hyphen between two digits: inside a word that is long enough to be split. */
const SPLIT = '\ue000';
const splits = (t: string) => t.replace(/\S{41,}/gu, (w) => w.replace(/(?<=\d)(?=\d)/g, SPLIT));
/** Compares letter by letter. Gives -1 if all of it is the same, otherwise the place in the approved text where the difference starts. */
function difference(want: string, found: string, at: number): number {
  for (let k = 0; k < want.length; k++) {
    if (want[k] === SPLIT) { if (found[at] === '-') at++; } else if (want[k] === found[at]) at++; else return k;
  }
  return at === found.length ? -1 : want.length;
}
const prose = (t: string) => blocks(t).map((b) => (b.type === 'text' ? b.text : b.items.map((x) => x.mark + x.text).join(' '))).join(' ');

/** Reads the finished PDF back and compares it with the approved proposal: every word, once, in the right order. */
export async function checkPdf(pdf: Buffer, approved: ClientProposal): Promise<void> {
  const p = printable(approved);
  const { extractText, getDocumentProxy } = await import('unpdf');
  const { text: pages } = await extractText(await getDocumentProxy(new Uint8Array(pdf)), { mergePages: false });
  const foot = (n: number) => solid(`${p.ref}, version ${p.version}Page ${n + 1} of ${pages.length}`);
  // The pages are joined first, because a line or a page may end after "1-" and go on with "2".
  const found = dashes(pages.map((t, n) => solid(t).replace(foot(n), '')).join(''));
  const parts: [string, string][] = [
    ['names', `Proposal for ${p.company_name} Prepared for ${p.client_name} Prepared by ${p.salesperson_name} Date: ${showDate(p.prepared)}`],
    ['introduction', `1. Introduction ${prose(p.sections.introduction)}`], ['project scope', `2. Project scope ${prose(p.sections.scope)}`], ['recommended approach', `3. Recommended approach ${prose(p.sections.approach)}`], ['deliverables', `4. Deliverables ${prose(p.sections.deliverables)}`],
    ['timeline', `5. Timeline ${p.timeline.label} ${p.timeline.value} ${prose(p.timeline.note)}`], ['pricing', `6. Pricing ${p.fee.label} ${p.fee.value} ${prose(p.fee.note)}`],
    ['next steps', `7. Next steps ${prose(p.sections.next_steps)}`], ['signature', `Warm regards, ${p.salesperson_name} Koya Talent`],
  ];
  // The parts are compared as one text, because a part may end with "1-" just before a heading that starts with "2".
  const upTo = (n: number) => dashes(solid(splits(parts.slice(0, n).map(([, x]) => x).join('\n'))));
  const want = upTo(parts.length);
  // Only our own name and marks, such as "Test copy", may stand before the title.
  let furthest = -1;
  for (let at = found.indexOf('Proposalfor'); at >= 0; at = found.indexOf('Proposalfor', at + 1)) {
    const place = difference(want, found, at);
    if (place < 0) return;
    furthest = Math.max(furthest, place);
  }
  const wrong = furthest < 0 ? parts[0] : parts.find((_, n) => upTo(n + 1).length > furthest);
  throw new Error(wrong ? `the ${wrong[0]} in the PDF is not the same as in the approved text` : 'the PDF is not the same as the approved text');
}
/** For sending: a document that is not complete is an error, so it is never saved or sent. */
export async function makeCheckedPdf(p: ClientProposal): Promise<Buffer> {
  const pdf = await makePdf(p);
  await checkPdf(pdf, p);
  return pdf;
}
