'use client';
import { ActionButton } from './ActionButton';
import { Brand } from './Brand';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition, type ReactNode } from 'react';
import type { Flag } from '@/lib/checks';
import type { Gap } from '@/lib/intake';
import { AI_SECTIONS, isAiSection, isSection, SECTION_TITLES, type SectionKey, type Sections } from '@/lib/sections';
import type { Term } from '@/lib/terms';
import { act, canReload, type Failed } from './post';
import { Problem } from './Problem';
import { Prose, TermBlock } from './Prose';
import { Status } from './Status';

type Mark = Flag & { confirmed_by: string | null };
export interface View {
  id: string; ref: string; status: 'draft' | 'submitted' | 'changes_requested' | 'approved'; version: number; author: string; lastEditor: string;
  me: { role: 'salesperson' | 'approver'; isAuthor: boolean; isLastEditor: boolean };
  company: string; client: string; recipient: string; salesperson: string; call: string;
  asked: { scope: string; exclusions: string; services: string; needs: string; goals: string; material: string; materialName: string; budget: string };
  fee: Term; timeline: Term; sections: Sections; simulatedDraft: boolean; gaps: Gap[]; flags: Mark[]; ready: boolean;
  deliveries: { version: number; status: 'sending' | 'sent' | 'failed' | 'uncertain'; detail: string; reference: string; recipient: string; at: string; document: boolean; linkOn: boolean; simulated: boolean; /** A test that contacted nobody. */ test: boolean }[];
  quotes: { section: string; quote: string }[]; draftLost: boolean;
  suggestions: { id: string; section: SectionKey; body: string; base_version: number }[];
  events: { type: string; ok: boolean; message: string; actor: string; version: number; at: string; code: string | null }[];
  decisions: { version: number; decision: 'approved' | 'changes_requested'; note: string; name: string; at: string }[];
  failureTests: boolean; simulatedWriter: boolean; simulatedEmail: boolean;
}
const DOCUMENT: (SectionKey | 'timeline' | 'pricing')[] = ['introduction', 'scope', 'approach', 'deliverables', 'timeline', 'pricing', 'next_steps'];
const SEND_TESTS = [['document', 'The document cannot be made'], ['email', 'The email is refused'], ['timeout', 'The email leaves, but no answer comes back'], ['log', 'The email leaves, but the result cannot be saved']] as const;

/** The amount and the time are only on the form after "Is it agreed?" was answered. */
const anchor = (g: Gap) => (/^timeline_/.test(g.field) ? 'timeline_status' : /^(fee_|currency|pricing_)/.test(g.field) ? 'pricing_status' : g.field);

export function Workspace({ v }: { v: View }) {
  const router = useRouter(), [loading, start] = useTransition();
  const [busy, setBusy] = useState(''), [writing, setWriting] = useState('');
  const [error, setError] = useState<Failed | null>(null), [info, setInfo] = useState('');
  // Unsaved text, and the version it was started from. That version is kept until the person decides, so a colleague's edit is never overwritten silently.
  const [edits, setEdits] = useState<Partial<Sections>>({}), [editBase, setEditBase] = useState(0), [conflict, setConflict] = useState<Failed | null>(null);
  const [rewrite, setRewrite] = useState<SectionKey | ''>(''), [note, setNote] = useState(''), [asking, setAsking] = useState(false), [failure, setFailure] = useState(''), [link, setLink] = useState('');

  const open = Object.keys(edits) as SectionKey[], unsaved = open.length > 0;
  const locked = !!busy || !!writing || loading || unsaved;
  const drafted = AI_SECTIONS.some((k) => v.sections[k].trim());
  const flags = drafted ? v.flags : [];
  const blocked = flags.filter((f) => f.severity === 'block'), toConfirm = flags.filter((f) => f.severity === 'confirm' && !f.confirmed_by);
  const delivery = v.deliveries.find((d) => d.version === v.version), older = v.deliveries.filter((d) => d.version !== v.version);
  const approval = v.decisions.find((d) => d.version === v.version && d.decision === 'approved');
  const asked = v.decisions[0]?.decision === 'changes_requested' && v.status !== 'approved' ? v.decisions[0] : null;
  /** Emails of other versions without a clear answer. They must be settled before anything newer is sent. */
  const unsettled = older.filter((d) => d.status === 'uncertain' || d.status === 'sending');
  // The log of each Claude call is written after the failure, so it is skipped here.
  const latest = v.events.find((e) => e.type !== 'ai_call');
  const lastFailed = !error && latest && !latest.ok && ['ai_failed', 'approval_failed'].includes(latest.type) ? latest : null;

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (unsaved) e.preventDefault(); };
    addEventListener('beforeunload', warn); return () => removeEventListener('beforeunload', warn);
  }, [unsaved]);
  useEffect(() => { setFailure(''); }, [v.status, v.version]);
  useEffect(() => { if (error || conflict) document.getElementById('messages')?.scrollIntoView({ block: 'center' }); }, [error, conflict]);
  /** Loads the current data. If the server, the database or the session is gone, the page stays as it is, because a failed reload would throw away unsaved text and the message. */
  async function refresh() { if (await canReload(v.id)) start(() => router.refresh()); }

  async function run<T>(action: string, body: object = {}, done?: (d: T) => void, base = v.version) {
    const slow = action === 'draft' || action === 'rewrite', set = slow ? setWriting : setBusy;
    set(action); setError(null); setInfo('');
    const r = await act<T>(v.id, action, base, body);
    if (r.error) { if (action === 'edit' && r.error.code === 'stale') setConflict(r.error); else setError(r.error); } else done?.(r.data);
    await refresh(); set('');
  }
  const save = () => run('edit', { sections: edits }, () => { setEdits({}); setConflict(null); }, editBase);
  const edit = (k: SectionKey) => { if (!unsaved) setEditBase(v.version); setEdits((e) => ({ ...e, [k]: v.sections[k] })); };
  const drop = (k: SectionKey) => setEdits(({ [k]: _, ...rest }) => rest);
  const written = (d: { saved: string }) => { setRewrite(''); setNote(''); if (d.saved === 'suggestion') setInfo('Someone changed the proposal while the new text was being written. Their change is kept, and the new text waits below as a suggestion.'); };
  const test = failure ? { simulate: failure } : {};

  // --- Parts ---
  const steps: [string, boolean][] = [['Answers', !v.gaps.length], ['Draft', drafted], ['Checks', drafted && v.ready], ['Approval', v.status === 'approved'], ['Sent', delivery?.status === 'sent']];
  const at = steps.findIndex(([, ok]) => !ok);
  const flagCard = (f: Mark) => (
    <div key={f.id} className={`flag ${f.severity === 'block' ? 'stop' : f.confirmed_by ? 'done' : 'warn'}`}>
      <p><strong>{f.severity === 'block' ? 'Must be corrected' : f.confirmed_by ? `${f.kind === 'question' ? 'Settled' : 'Confirmed'} by ${f.confirmed_by}` : f.kind === 'question' ? 'Open question' : 'Please confirm'}</strong> {f.message}</p>
      {f.excerpt && <blockquote>{f.excerpt}</blockquote>}
      {f.severity === 'confirm' && !f.confirmed_by && (f.kind === 'question'
        // "Yes" does not answer an open question, so a person says that it is settled, or changes the proposal first.
        ? <><p>If the answer changes the proposal, update the answers or the text first.</p><div className="row"><button disabled={locked} onClick={() => run('confirm', { flag: f.id })}>Settled, nothing to change</button><Link className="quiet" href={`/proposals/${v.id}/answers`}>Edit the answers</Link></div></>
        : <button disabled={locked} onClick={() => run('confirm', { flag: f.id })}>Yes, this is right</button>)}
    </div>);
  const picker = (options: readonly (readonly [string, string])[]) => v.failureTests && (
    <label className="test"><span>Simulate a failure (test)</span><select value={failure} onChange={(e) => setFailure(e.target.value)}><option value="">No, run normally</option>{options.map(([x, label]) => <option key={x} value={x}>{label}</option>)}</select>{!v.simulatedEmail && failure && <span>No real email is sent in this test.</span>}</label>);
  type Sent = View['deliveries'][number];
  // After a test nobody was contacted, so "it was sent" is not a possible answer.
  const answers = (d: Sent) => d.test ? <div className="row"><button className="main" disabled={locked} onClick={() => run('resolve', { found: false }, undefined, d.version)}>Close the test</button></div> : <div className="row"><button className="main" disabled={locked} onClick={() => run('resolve', { found: true }, undefined, d.version)}>I found it, it was sent</button><button disabled={locked} onClick={() => run('resolve', { found: false }, undefined, d.version)}>It is not there</button></div>;
  const sentFolder = (d: Sent) => (v.simulatedEmail ? <Link href={`/outbox#${d.reference}`} target="_blank">simulated outbox</Link> : 'Sent folder');
  const sendButton = (label: string, again = false) => <>{picker(SEND_TESTS)}<ActionButton label={label} busyLabel="Sending" busy={busy === 'send'} disabled={locked} failure={failure} again={again} simulated={v.simulatedEmail} onClick={() => run('send', test)} /></>;

  function next(): ReactNode {
    if (v.status === 'approved') {
      const by = approval && <p>Version {v.version} was approved by {approval.name}, {approval.at}.</p>;
      if (unsettled.length && delivery?.status !== 'sent' && delivery?.status !== 'uncertain') return <><h2>Settle the earlier {unsettled.every((d) => d.test) ? 'test' : 'email'} first</h2>{by}<p>Version {v.version} can be sent after you answer the question above.</p></>;
      if (!delivery) return <><h2>Send it to the client</h2>{by}<p>It goes to <strong>{v.recipient}</strong> with a link and a PDF.</p>{sendButton('Send to client')}</>;
      if (delivery.status === 'failed') return <><h2>The email was not sent</h2><p>{delivery.detail}</p><p>Nothing reached the client. You can send again to <strong>{delivery.recipient}</strong>.</p>{sendButton('Send again', true)}</>;
      if (delivery.status === 'sending' && delivery.test) return <><h2>The test has no result yet</h2><p>{delivery.detail}</p><p>Reference <strong>{delivery.reference}</strong>. You can close the test 2 minutes after it started.</p><button disabled={loading} onClick={refresh}>Check again</button></>;
      if (delivery.status === 'sending') return <><h2>No result yet</h2>{delivery.detail && <p>{delivery.detail}</p>}<p>Reference <strong>{delivery.reference}</strong>. If there is no result 2 minutes after sending, the app will ask you to check the Sent folder.</p><button disabled={loading} onClick={refresh}>Check again</button></>;
      if (delivery.status === 'uncertain' && delivery.test) return <><h2>Close this test</h2><p>{delivery.detail}</p><p>Reference <strong>{delivery.reference}</strong>. After you close it, you can send the proposal for real.</p>{answers(delivery)}</>;
      if (delivery.status === 'uncertain') return <><h2>Did this email leave?</h2><p>{delivery.detail}</p><p>Look for reference <strong>{delivery.reference}</strong> in the {sentFolder(delivery)}. The app will not send again until you answer.</p>{answers(delivery)}</>;
      return <><h2>Sent{delivery.simulated ? ' (simulated)' : ''}</h2>{by}<p>{delivery.simulated ? 'Saved in the simulated outbox for' : 'Accepted for'} <strong>{delivery.recipient}</strong>, {delivery.at}. Reference <strong>{delivery.reference}</strong>.</p><p className="muted">{delivery.simulated ? 'Nobody received this email.' : 'This proves the email left, not that the client read it.'}</p></>;
    }
    if (v.status === 'submitted') {
      if (v.me.role !== 'approver') return <><h2>Waiting for approval</h2><p>An approver must read this version before it can be sent. If you change anything, submit it again.</p></>;
      if (v.me.isAuthor || v.me.isLastEditor) return <><h2>Another person must approve this</h2><p>{v.me.isAuthor ? 'You created this proposal' : 'You made the last change'}, so you cannot approve it.</p></>;
      return <><h2>Review version {v.version}</h2><p>Compare the draft with the original scope, exclusions and terms. The checks cannot understand meaning, so look for promises that nobody made. If you change the text yourself, another person must approve it.</p>
        {picker([['approval', 'The approval cannot be saved']])}
        {asking ? <div className="stack"><label className="field"><span>What should change?</span><textarea rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} autoFocus /></label><div className="row"><button className="main" disabled={locked || !note.trim()} onClick={() => run('request-changes', { note }, () => { setAsking(false); setNote(''); })}>Send back</button><button onClick={() => setAsking(false)}>Cancel</button></div></div>
          : <div className="row"><ActionButton label={`Approve version ${v.version}`} busyLabel="Approving" busy={busy === 'approve'} disabled={locked} failure={failure} simulated={false} real="approve for real" onClick={() => run('approve', test)} /><button disabled={locked} onClick={() => setAsking(true)}>Request changes</button></div>}</>;
    }
    const noDraft = v.gaps.filter((g) => g.level === 'write');
    if (!drafted) return <><h2>{noDraft.length ? 'Some answers are missing' : 'Write the first draft'}</h2><p>{noDraft.length ? 'The app does not guess. Answer the open questions, then write the draft.' : 'The writer never receives the price, timeline and budget fields. Your notes are sent, with exact private amounts removed where they can be recognised, so leave private details out.'}</p>
      {noDraft.length ? <Link className="button main" href={`/proposals/${v.id}/answers#${noDraft[0].field}`}>Complete the answers</Link> : <button className="main" disabled={locked} onClick={() => run('draft', {}, written)}>{writing ? 'Writing' : `Write the draft${v.simulatedWriter ? ' (simulated)' : ''}`}</button>}</>;
    const left = [v.gaps.length && `${v.gaps.length} missing ${v.gaps.length > 1 ? 'answers' : 'answer'}`, blocked.length && `${blocked.length} to correct`, toConfirm.length && `${toConfirm.length} to confirm`].filter(Boolean);
    return <><h2>{v.ready ? 'Ready for approval' : 'Finish the checks'}</h2><p>{v.ready ? 'Read the draft once more. The checks cannot understand meaning.' : `Before it can be submitted: ${left.join(', ')}. They are marked in the draft.`}</p><button className="main" disabled={locked || !v.ready} onClick={() => run('submit')}>{busy === 'submit' ? 'Submitting' : 'Submit for approval'}</button></>;
  }

  const section = (k: (typeof DOCUMENT)[number]) => {
    const mine = flags.filter((f) => f.section === k), editing = isSection(k) && k in edits;
    return (
      <section key={k} id={k} className="part">
        <div className="parthead"><h2>{isSection(k) ? SECTION_TITLES[k] : k === 'timeline' ? 'Timeline' : 'Pricing'}</h2>
          {isSection(k) && !editing && <div className="row tools"><button className="quiet" disabled={!!busy || loading} onClick={() => edit(k)}>Edit</button>{isAiSection(k) && drafted && <button className="quiet" disabled={locked} onClick={() => { setRewrite(rewrite === k ? '' : k); setNote(''); }}>Rewrite</button>}</div>}
          {!isSection(k) && <Link className="quiet" href={`/proposals/${v.id}/answers#${k === 'timeline' ? 'timeline_status' : 'pricing_status'}`}>Change the terms</Link>}
        </div>
        {!isSection(k) ? <><TermBlock t={k === 'timeline' ? v.timeline : v.fee} /><p className="muted small">Printed by the app from the confirmed terms.</p></>
          : editing ? <div className="stack"><textarea aria-label={`${SECTION_TITLES[k]}, your text`} rows={Math.min(22, Math.max(6, (edits[k] ?? '').split('\n').length + Math.ceil((edits[k] ?? '').length / 80)))} maxLength={10000} value={edits[k]} onChange={(e) => setEdits((x) => ({ ...x, [k]: e.target.value }))} /><div className="row"><button className="main" disabled={!!busy || loading || !!conflict} onClick={save}>{busy === 'edit' ? 'Saving' : open.length > 1 ? `Save all ${open.length} edited sections` : 'Save as a new version'}</button><button onClick={() => drop(k)}>Discard my text</button></div>{(v.status === 'approved' || v.status === 'submitted') && <p className="warntext">Saving makes a new version. It must be submitted and approved again.</p>}</div>
          : v.sections[k].trim() ? <Prose text={v.sections[k]} /> : <p className="muted">Nothing written yet.</p>}
        {rewrite === k && !editing && <div className="stack box"><label className="field"><span>What should be different? (optional)</span><input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} /></label>{v.simulatedWriter && <p className="muted small">Simulated mode cannot follow an instruction. It writes the same facts with a different opening.</p>}<div className="row"><button className="main" disabled={locked} onClick={() => run('rewrite', { section: k, instruction: note }, written)}>{writing ? 'Writing' : `Rewrite only this section${v.simulatedWriter ? ' (simulated)' : ''}`}</button><button onClick={() => setRewrite('')}>Cancel</button></div></div>}
        {v.suggestions.filter((x) => x.section === k).map((x) => <div key={x.id} className="notice info"><p><strong>Suggestion</strong> Written from version {x.base_version}, before someone changed the proposal.</p><div className="box"><Prose text={x.body} /></div><div className="row"><button className="main" disabled={locked} onClick={() => run('suggestion', { suggestion: x.id, use: true })}>Use this text</button><button disabled={locked} onClick={() => run('suggestion', { suggestion: x.id, use: false })}>Dismiss</button></div></div>)}
        {v.quotes.filter((x) => x.section === k).map((x) => <p key={x.quote} className="muted small">Found in the supporting material, which does not prove it is correct: “{x.quote.length > 200 ? `${x.quote.slice(0, 200)}…` : x.quote}”</p>)}
        {mine.map(flagCard)}
      </section>);
  };
  const original = (title: string, text: string, none: string) => <div className="orig"><h3>{title}</h3>{text.trim() ? <Prose text={text} /> : <p className="warntext">{none}</p>}</div>;
  const theirs = conflict?.sections as Sections | undefined;

  return (
    <>
      <div className="head">
        <div><p className="muted">{v.ref}, version {v.version}. Created by {v.author}, last change by {v.lastEditor}.</p><div className="title"><h1>{v.company || 'No company yet'}</h1><Status value={v.status} />{delivery && <Status value={delivery.status} simulated={delivery.simulated && delivery.status === 'sent'} />}{v.simulatedDraft && <span className="tag sim">Simulated draft</span>}</div></div>
        <div className="row"><Link className="button" href={`/proposals/${v.id}/answers`}>Edit the answers</Link>{drafted && <a className="button" href={`/api/proposals/${v.id}/pdf`} target="_blank" rel="noreferrer">Preview PDF</a>}</div>
      </div>
      <ol className="steps">{steps.map(([label, ok], n) => <li key={label} className={ok ? 'ok' : ''} aria-current={n === at ? 'step' : undefined}>{label}{ok && <span className="sr"> done</span>}</li>)}</ol>

      <div id="messages">
        {error && <Problem error={error}>{error.code === 'stale' && <p><button disabled={loading} onClick={() => { setError(null); refresh(); }}>Show the current version</button></p>}</Problem>}
        {!lastFailed && !error && v.draftLost && !drafted && !writing && <Problem error={{ code: 'ai_unknown', message: 'Your answers are saved, but the request for the draft got no answer.' }} />}
        {lastFailed && <Problem error={{ code: lastFailed.code ?? lastFailed.type, message: `${lastFailed.message} (${lastFailed.at})` }} />}
        {info && <p className="notice info" role="status">{info}</p>}
        {conflict && theirs && (
          <div className="notice stop" role="alert">
            <p><strong>What happened</strong> {conflict.message}</p>
            <p><strong>Your text is still here.</strong> Compare it, then decide.</p>
            {open.map((k) => <div className="versus" key={k}><h3>{SECTION_TITLES[k]}</h3><div><h4>Saved now</h4><Prose text={theirs[k] || 'Empty'} /></div><div><h4>Yours, not saved</h4><Prose text={edits[k] || 'Empty'} /></div></div>)}
            <p className="row"><button className="main" onClick={() => { setEditBase(Number(conflict.current_version)); setConflict(null); refresh(); }}>Keep mine and continue editing</button><button onClick={() => { setEdits({}); setConflict(null); refresh(); }}>Discard mine</button></p>
          </div>)}
      </div>


      <div className="desk">
        <aside className="rail" aria-label="Next action and agreed answers">
          {unsettled.map((d) => <div className="next card" key={d.reference}><h2>{d.test ? 'Close the earlier test' : 'Did the earlier email leave?'}</h2><p>{d.detail || 'There is no result yet.'}</p>{d.status === 'uncertain' && d.test ? <><p>Version {d.version}, reference <strong>{d.reference}</strong>.</p>{answers(d)}</> : d.status === 'uncertain' ? <><p>Version {d.version} went to <strong>{d.recipient}</strong>. Look for reference <strong>{d.reference}</strong> in the {sentFolder(d)}.</p>{answers(d)}</> : <><p>Reference <strong>{d.reference}</strong>. If there is no result 2 minutes after sending, the app will ask you to check the Sent folder.</p><button disabled={loading} onClick={refresh}>Check again</button></>}</div>)}
          <div className="next card">{next()}{unsaved && <p className="warntext">You have unsaved text. Save it or discard it first.</p>}</div>
          <details className="card" open><summary><h2>Agreed on the call</h2></summary>
          <p className="muted small">As typed by the salesperson. Compare it with the draft.</p>
          {original('Original scope', v.asked.scope, 'Nothing was entered.')}
          {original('Exclusions', v.asked.exclusions, 'No exclusions were entered. Check the scope and ask the salesperson.')}
          <div className="orig"><h3>Confirmed terms</h3><TermBlock t={v.fee} /><TermBlock t={v.timeline} /></div>
          {original('Services or deliverables', v.asked.services, 'Nothing was entered.')}
          {original('What the client needs', v.asked.needs, 'Nothing was entered.')}
          {original('Goals', v.asked.goals, 'Nothing was entered.')}
          <div className="orig"><h3>Recipient</h3><p>{v.client || 'No name yet'}, {v.recipient || 'no email yet'}</p>{v.call && <p className="muted small">Call on {v.call}</p>}</div>
          {v.asked.budget && <div className="orig"><h3>Private budget</h3><p>{v.asked.budget}</p><p className="muted small">For the team only. It must not appear in the draft.</p></div>}
          {v.asked.material && <details className="orig"><summary>Supporting material{v.asked.materialName && `: ${v.asked.materialName}`}</summary><p className="lines small">{v.asked.material}</p></details>}
        </details>
        </aside>
        <div className="work">
      {asked && <div className="notice warn"><p><strong>{asked.name} asked for changes</strong> to version {asked.version}, {asked.at}.</p><Prose text={asked.note} /></div>}
      {v.gaps.length > 0 && <div className="notice warn"><p><strong>Questions about missing answers</strong></p><ul className="gaps">{v.gaps.map((g) => <li key={g.field + g.question}><Link href={`/proposals/${v.id}/answers#${anchor(g)}`}>{g.label}</Link> {g.question}</li>)}</ul></div>}
          <article className="paper" aria-label="Draft">
            <header><Brand /><h1>Proposal for {v.company || 'the client'}</h1><p className="muted">Prepared for {v.client || 'the client'}<br />Prepared by {v.salesperson || 'nobody yet'}</p></header>
            {flags.filter((f) => f.section === 'general').map(flagCard)}
            {DOCUMENT.map(section)}
          </article>
          {drafted && v.status !== 'approved' && <p className="row"><button disabled={locked} onClick={() => { if (confirm('This replaces the introduction, scope, approach and deliverables with a new draft. The current version stays in the history. Continue?')) void run('draft', {}, written); }}>{writing === 'draft' ? 'Writing' : `Write a whole new draft${v.simulatedWriter ? ' (simulated)' : ''}`}</button></p>}
      {v.deliveries.length > 0 && <section className="card"><h2>Delivery</h2>
        {[...(delivery ? [delivery] : []), ...older].map((d) => <div className="delivery" key={d.reference}><p><strong>{d.reference}</strong> <Status value={d.status} simulated={d.simulated && d.status === 'sent'} /></p><p>To {d.recipient}, {d.at}. {d.detail}</p><p className="row">{d.document && <a className="button" href={`/api/proposals/${v.id}/pdf?version=${d.version}`} target="_blank" rel="noreferrer">Open the saved PDF</a>}{d.version !== v.version && !d.linkOn ? <span className="muted small">This version was never sent, so its link cannot be shared.</span> : <button disabled={locked} onClick={() => run<{ link: string }>('copy-link', {}, async (r) => { setLink(r.link); try { await navigator.clipboard.writeText(r.link); setInfo('Link copied. This is logged as copied, not as received by the client.'); } catch { setInfo('The link is shown under Delivery. Copy it from there.'); } }, d.version)}>{d.document ? 'Copy the client link' : 'Copy the client link (web page only)'}</button>}</p>{d.status === 'uncertain' && answers(d)}</div>)}
        {link && <label className="field"><span>Client link</span><input readOnly value={link} onFocus={(e) => e.target.select()} /></label>}
      </section>}

      <section className="card"><h2>History</h2><ol className="history">{v.events.map((e, n) => <li key={n} className={e.ok ? '' : 'bad'}><span className="muted">{e.at}</span><span>{!e.ok && <strong>Failed. </strong>}{e.message}<small>{e.actor}, version {e.version}</small></span></li>)}</ol></section>
        </div>
      </div>

    </>
  );
}
