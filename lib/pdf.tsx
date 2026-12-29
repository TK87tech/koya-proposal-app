import { join } from 'path';
import { Document, Font, Page, renderToBuffer, StyleSheet, Text, View } from '@react-pdf/renderer';
import type { ReactNode } from 'react';
import type { ClientProposal } from './proposals';
import type { Term } from './terms';
import { blocks, showDate } from './text';

// Full fonts, so names such as Anyanwụ print correctly. The built-in PDF fonts only know Western European letters.
const font = (file: string) => join(process.cwd(), 'assets', 'fonts', file);
Font.register({ family: 'Sans', fonts: [{ src: font('HankenGrotesk_400Regular.ttf') }, { src: font('HankenGrotesk_650SemiBold.ttf'), fontWeight: 600 }] });
// Hanken Grotesk has no naira sign, so letters it does not have come from Public Sans.
Font.register({ family: 'Spare', fonts: [{ src: font('PublicSans_400Regular.ttf') }, { src: font('PublicSans_600SemiBold.ttf'), fontWeight: 600 }] });
Font.registerHyphenationCallback((word) => [word]);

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

const Prose = ({ text }: { text: string }) => blocks(text).map((b, n) => b.type === 'text' ? <Text key={n} style={s.p}>{b.text}</Text>
  : <View key={n} style={{ marginBottom: 4 }}>{b.items.map((x, m) => <View key={m} style={s.item} wrap={false}><Text style={s.mark}>{x.mark}</Text><Text style={s.itemText}>{x.text}</Text></View>)}</View>);
const Section = ({ title, children, whole = false }: { title: string; children: ReactNode; whole?: boolean }) => <View wrap={!whole}><Text style={s.h2} minPresenceAhead={70}>{title}</Text>{children}</View>;
const TermBlock = ({ t }: { t: Term }) => <><View style={s.term} wrap={false}><Text style={s.meta}>{t.label}</Text><Text style={s.termValue}>{t.value}</Text></View><Prose text={t.note} /></>;

/** Makes the client's document. `draft` marks a preview that is not approved, `label` is any other mark for the top. */
export async function makePdf(p: ClientProposal, draft = false, label = ''): Promise<Buffer> {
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
        <Section title="5. Timeline" whole><TermBlock t={p.timeline} /></Section>
        <Section title="6. Pricing" whole><TermBlock t={p.fee} /></Section>
        <Section title="7. Next steps"><Prose text={p.sections.next_steps} /></Section>
        <View style={{ marginTop: 10 }} wrap={false}><Text style={s.plain}>Warm regards,</Text><Text style={{ ...body, fontWeight: 600, marginTop: 4 }}>{p.salesperson_name}</Text><Text style={s.plain}>Koya Talent</Text></View>
        <View style={s.foot} fixed><Text>{p.ref}, version {p.version}</Text><Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} /></View>
      </Page>
    </Document>);
}
