import { blocks } from '@/lib/text';

export function Prose({ text }: { text: string }) {
  return <>{blocks(text).map((b, n) => b.type === 'text' ? <p key={n} className="lines">{b.text}</p>
    : <ul key={n} className="items">{b.items.map((x, m) => <li key={m}><span aria-hidden={x.mark === '•'}>{x.mark}</span><span>{x.text}</span></li>)}</ul>)}</>;
}
export const TermBlock = ({ t }: { t: { label: string; value: string; note: string } }) => (
  <div className="term"><span>{t.label}</span><strong>{t.value}</strong>{t.note && <div className="note"><Prose text={t.note} /></div>}</div>
);
