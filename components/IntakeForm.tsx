'use client';
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { EXAMPLE, FIELD, fieldName } from '@/lib/fields';
import { clearHidden, CURRENCIES, findGaps, IntakeSchema, type Intake } from '@/lib/intake';
import { act, canReload, post, type Failed } from './post';
import { Problem } from './Problem';

type Key = keyof Intake;
type Values = Record<Key, string>;
const KEYS = Object.keys(FIELD) as Key[];
const asText = (i: Partial<Record<Key, unknown>>) => Object.fromEntries(KEYS.map((k) => [k, i[k] === null || i[k] === undefined ? '' : String(i[k])])) as Values;

interface Props { initial?: Partial<Intake>; edit?: { id: string; ref: string; base: number; approved: boolean }; example?: boolean; today: string; me: string }

export function IntakeForm({ initial, edit, example, today, me }: Props) {
  const [start] = useState(() => asText(initial ?? { salesperson_name: me }));
  const [v, setV] = useState(start), [base, setBase] = useState(edit?.base ?? 0);
  const [busy, setBusy] = useState(''), [error, setError] = useState<Failed | null>(null), [bad, setBad] = useState<Record<string, string>>({}), [file, setFile] = useState('');
  // Set when the answers are saved but the draft request got no answer and the saved page cannot be opened yet.
  const [saved, setSaved] = useState('');
  const leaving = useRef(false), top = useRef<HTMLDivElement>(null);
  const differs = (...ks: Key[]) => ks.some((k) => v[k] !== start[k]);
  // An amount or a time only counts while it is agreed, so that answer goes with it.
  const changed = KEYS.filter((k) => differs(k) || (k === 'pricing_status' && v[k] === 'agreed' && differs('fee_min', 'fee_max')) || (k === 'timeline_status' && v[k] === 'agreed' && differs('timeline_min', 'timeline_max')));

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (changed.length && !leaving.current) e.preventDefault(); };
    addEventListener('beforeunload', warn); return () => removeEventListener('beforeunload', warn);
  });
  const show = () => setTimeout(() => (document.querySelector<HTMLElement>('[aria-invalid="true"]') ?? top.current)?.scrollIntoView({ block: 'center' }), 0);
  const set = (k: Key, value: string) => {
    // Choosing "Not agreed yet" also clears the numbers that disappear, so they cannot block or confuse anything later.
    setV((x) => { const y = { ...x, [k]: value }; return k === 'pricing_status' || k === 'timeline_status' ? clearHidden(y) : y; });
    const gone = k === 'pricing_status' ? [k, 'fee_min', 'fee_max'] : k === 'timeline_status' ? [k, 'timeline_min', 'timeline_max'] : [k];
    setBad((b) => Object.fromEntries(Object.entries(b).filter(([x]) => !gone.includes(x))));
  };
  const go = (path: string) => { leaving.current = true; location.assign(path); };

  async function save(e: FormEvent, write: boolean) {
    e.preventDefault();
    if (saved) return; // Already saved once. A second save would create a second proposal.
    setError(null); setBad({});
    // The same reading rules as on the server, so an unclear number is shown beside its field at once.
    const read = IntakeSchema.safeParse(v);
    if (!read.success) { setBad(Object.fromEntries(read.error.issues.map((x) => [String(x.path[0]), x.message]))); show(); return; }
    setBusy(write ? 'write' : 'save');
    if (edit) {
      // Only the answers this person changed are sent, so a colleague's other answers are never overwritten.
      const r = await act(edit.id, 'edit', base, { intake: Object.fromEntries(changed.map((k) => [k, v[k]])) });
      if (!r.error) return go(`/proposals/${edit.id}`);
      failed(r.error);
    } else {
      const r = await post<{ id: string; version: number }>('/api/proposals', { intake: v });
      if (r.error) return failed(r.error);
      let path = `/proposals/${r.data.id}`;
      // If writing fails, the answers are already saved. The next page shows the reason from the history. A lost connection is not in the history, so it is passed on.
      if (write && !findGaps(read.data).some((g) => g.level === 'write')) {
        const d = await act(r.data.id, 'draft', r.data.version);
        if (d.error && ['offline', 'unexpected', 'db_down'].includes(d.error.code)) {
          path += '?draft=unknown';
          if (!(await canReload(r.data.id))) { leaving.current = true; setSaved(path); return failed({ code: 'ai_unknown_form', message: 'Your answers are saved, but the request for the draft got no answer.' }); }
        }
      }
      go(path);
    }
  }
  function failed(x: Failed) { setBusy(''); setError(x); if (x.fields) setBad(x.fields as Record<string, string>); show(); }

  async function upload(f: File | undefined) {
    if (!f) return;
    setBusy('file'); setFile('');
    const form = new FormData(); form.set('file', f);
    const r = await post<{ text: string; cut: boolean }>('/api/extract', form);
    setBusy('');
    if (r.error) { setBad((b) => ({ ...b, supporting_material: r.error.message })); return; }
    setV((x) => ({ ...x, supporting_material: r.data.text, supporting_name: x.supporting_name || f.name.slice(0, 200) }));
    setFile(`Text read from ${f.name}.${r.data.cut ? ' It was longer than 30,000 characters, so the end was left out.' : ''} Check it below.`);
  }

  // --- Fields ---
  const hintId = (k: Key) => `${k}-hint`;
  const wrap = (k: Key, input: ReactNode, hint?: string, wide = false) => (
    <div className={`field${wide ? ' wide' : ''}`}>
      <label htmlFor={k}>{FIELD[k]}</label>{hint && <p className="hint" id={hintId(k)}>{hint}</p>}{input}{bad[k] && <p className="bad" id={`${k}-bad`}>{bad[k]}</p>}
    </div>);
  const common = (k: Key, hint?: string) => ({ id: k, name: k, value: v[k], 'aria-invalid': bad[k] ? true : undefined, 'aria-describedby': [hint && hintId(k), bad[k] && `${k}-bad`].filter(Boolean).join(' ') || undefined, onChange: (e: { target: { value: string } }) => set(k, e.target.value) });
  const line = (k: Key, hint?: string, more: object = {}) => wrap(k, <input {...common(k, hint)} {...more} />, hint);
  const area = (k: Key, hint?: string, rows = 4, max = 4000) => wrap(k, <textarea rows={rows} maxLength={max} {...common(k, hint)} />, hint, true);
  const pick = (k: Key, options: [string, string][], hint?: string) => wrap(k, <select {...common(k, hint)}><option value="">Choose</option>{options.map(([x, label]) => <option key={x} value={x}>{label}</option>)}</select>, hint);
  const group = (title: string, about: string, children: ReactNode) => <fieldset className="card"><legend>{title}</legend><p className="muted">{about}</p><div className="grid">{children}</div></fieldset>;

  const conflict = error?.code === 'stale' ? asText(error.intake as Intake) : null;
  return (
    <form onSubmit={(e) => save(e, !edit)} noValidate>
      <div ref={top}>
        {error && !conflict && <Problem error={error} />}
        {conflict && (
          <div className="notice stop" role="alert">
            <p><strong>What happened</strong> {error!.message}</p>
            <p><strong>Your answers are still on this page.</strong> {changed.length ? 'Compare them with what is saved now:' : 'You have not changed anything.'}</p>
            {changed.length > 0 && <table className="compare"><thead><tr><th>Answer</th><th>Saved now</th><th>Yours</th></tr></thead><tbody>{changed.map((k) => <tr key={k}><td>{FIELD[k]}</td><td>{conflict[k] || 'Empty'}</td><td>{v[k] || 'Empty'}</td></tr>)}</tbody></table>}
            <p className="row"><button type="button" className="main" onClick={() => { setBase(Number(error!.current_version)); setError(null); }}>Keep mine and continue</button><button type="button" onClick={() => go(`/proposals/${edit!.id}/answers`)}>Discard mine, load the saved answers</button></p>
          </div>)}
      </div>
      {example && !edit && <p className="row"><button type="button" onClick={() => setV({ ...asText(EXAMPLE), date_of_call: today })}>Fill in a made-up example</button><span className="muted">A made-up client, for tests and demos only.</span></p>}
      {edit?.approved && <p className="notice warn">This version is approved. Any change here creates a new version that needs a new approval, even if only the email address changes.</p>}

      {group('The client', 'Who the proposal is for and where it goes.', <>
        {line('client_name')}{line('company_name')}{line('client_email', 'The approved proposal goes to this address.', { type: 'email', inputMode: 'email' })}{line('date_of_call', undefined, { type: 'date', max: today })}{line('salesperson_name')}
      </>)}
      {group('What was discussed', 'Use the client\'s own facts and numbers. The checks compare the draft with these answers.', <>
        {area('client_needs_summary', 'The problem the client described.')}{area('goals_and_objectives', 'The result the client wants.', 3)}
      </>)}
      {group('The work', 'The approver sees these answers beside the draft.', <>
        {area('project_scope', 'What will be built or delivered.')}{area('exclusions', 'What is left out. Write it now, so nobody assumes it later.', 3, 2000)}{area('recommended_services', 'One per line or one per sentence.')}
      </>)}
      {group('Timeline', 'The app prints this in the proposal itself. The writer never changes it.', <>
        {pick('timeline_status', [['agreed', 'Agreed with the client'], ['not_agreed', 'Not agreed yet']])}
        {v.timeline_status === 'agreed' && <>{line('timeline_min', 'A whole number, like 4.', { inputMode: 'numeric' })}{pick('timeline_unit', [['days', 'Days'], ['weeks', 'Weeks'], ['months', 'Months']])}{line('timeline_max', 'Only for a range.', { inputMode: 'numeric' })}</>}
        {area('timeline_notes', 'The client will see this note.', 2, 1500)}
      </>)}
      {group('Price', 'The app prints this in the proposal itself. The price fields are never sent to the writer.', <>
        {pick('pricing_status', [['agreed', 'Agreed with the client'], ['not_agreed', 'Not agreed yet']])}
        {v.pricing_status === 'agreed' && <>{pick('fee_basis', [['one_time', 'One-time fee'], ['monthly', 'Monthly fee'], ['hourly', 'Hourly rate']])}{line('fee_min', 'Like 6000 or 6,000.50.', { inputMode: 'decimal' })}{pick('currency', CURRENCIES.map((c) => [c, c]))}{line('fee_max', 'Only for a range.', { inputMode: 'decimal' })}</>}
        {area('pricing_notes', 'The client will see this note.', 2, 1500)}
        {line('private_budget', 'For the team only. This field is never sent to the writer and never shown to the client.')}
      </>)}
      {group('Supporting material', 'Optional. An email, notes or an old proposal that helps the writer.', <>
        <p className="notice warn wide">This text is sent to the writer. The exact price, budget and client email are removed where they can be recognised, but not every wording is. Leave out anything private.</p>
        <div className="field"><label htmlFor="file">Read a file</label><p className="hint">.txt, .md, .docx or .pdf, up to 4 MB. It replaces the text below.</p><input id="file" type="file" accept=".txt,.md,.docx,.pdf" disabled={busy !== ''} onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ''; }} />{(busy === 'file' || file) && <p className="hint" role="status">{busy === 'file' ? 'Reading the file' : file}</p>}</div>
        {line('supporting_name', 'For example "Email from Ada, 12 December".')}
        {area('supporting_material', 'The writer reads this as reference only.', 6, 30000)}
      </>)}
      <div className="actions">
        {saved ? <a className="button main" href={saved}>Open the saved proposal</a> : edit ? <><button className="main" disabled={busy !== '' || !changed.length}>{busy ? 'Saving' : 'Save as a new version'}</button><Link className="button" href={`/proposals/${edit.id}`}>Back without saving</Link></>
          : <><button className="main" disabled={busy !== ''}>{busy === 'write' ? 'Writing the draft' : 'Save and write the draft'}</button><button type="button" disabled={busy !== ''} onClick={(e) => save(e, false)}>{busy === 'save' ? 'Saving' : 'Save for later'}</button></>}
        {Object.keys(bad).length > 0 && <p className="bad">Check: {Object.keys(bad).map(fieldName).join(', ')}.</p>}
      </div>
    </form>
  );
}
