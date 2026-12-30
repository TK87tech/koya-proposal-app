import { createHash, randomBytes } from 'crypto';
import type { PoolClient } from 'pg';
import { answerPrints, ANSWERS, currentQuotes, materialHash, NAMES, questionsAbout, reviewQuestions, rewriteSection, stopIfMissing, workPrints, writeDraft, type AnswerPrints, type Call, type LogCall, type Model, type Origin, type Quote } from './ai';
import { loadUser, mustBeApprover, type User } from './auth';
import { checkProposal, flag, leftOut, type Flag } from './checks';
import { pool, q, tx, type Q } from './db';
import { currentSender, isMadeUp, proposalEmail, SendRefused, type Sender } from './email';
import { AppError, isDbDown } from './errors';
import { fieldName } from './fields';
import { findGaps, IntakeSchema, type Gap, type Intake } from './intake';
import { AI_SECTIONS, EMPTY_SECTIONS, isSection, SECTION_TITLES, SECTIONS, STANDARD_NEXT_STEPS, type AiSectionKey, type SectionKey, type Sections } from './sections';
import { feeTerm, timelineTerm } from './terms';

/**
 * Every write locks the proposal row first, so two people can never change it at the same moment.
 * Every write names the version it started from. Versions are added, never changed.
 */
export type Status = 'draft' | 'submitted' | 'changes_requested' | 'approved';
export interface AiNotes extends Origin { simulated?: boolean; questions: string[]; material_used: Quote[] }
export interface Version { version: number; intake: Intake; sections: Sections; ai: AiNotes; content_hash: string; change: string; created_by: string; created_at: Date }
interface Row { id: string; ref: string; created_by: string; status: Status; current_version: number }
export interface Delivery { id: string; proposal_id: string; version: number; recipient: string; reference: string; public_token: string; link_active: boolean; status: 'sending' | 'sent' | 'failed' | 'uncertain'; detail: string; provider_id: string | null; pdf_sha256: string | null; updated_at: Date }
const DELIVERY = 'id, proposal_id, version, recipient, reference, public_token, link_active, status, detail, provider_id, pdf_sha256, updated_at';
const NO_AI: AiNotes = { questions: [], material_used: [] };

/** Keys in a fixed order, because the database does not keep the order in which they were saved. */
const ordered = (v: unknown): unknown => Array.isArray(v) ? v.map(ordered)
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, ordered(x)])) : v;
export const contentHash = (intake: Intake, sections: Sections) => createHash('sha256').update(JSON.stringify(ordered({ intake, sections }))).digest('hex');

// --- Shared steps -----------------------------------------------------------------------------

async function event(c: Q, proposal: string | null, version: number | null, actor: string, type: string, message: string, ok = true, detail: object = {}) {
  await q('insert into events (proposal_id, version, actor, type, ok, message, detail) values ($1, $2, $3, $4, $5, $6, $7)', [proposal, version, actor, type, ok, message, detail], c);
}
const isId = (id: unknown) => typeof id === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
const notFound = () => new AppError(404, 'This proposal does not exist.', 'not_found');

async function lock(c: PoolClient, id: string): Promise<Row> {
  const [p] = isId(id) ? await q<Row>('select id, ref, created_by, status, current_version from proposals where id = $1 for update', [id], c) : [];
  if (!p) throw notFound();
  return p;
}
async function getVersion(id: string, version: number, c?: Q): Promise<Version> {
  const [v] = await q<Version>('select version, intake, sections, ai, content_hash, change, created_by, created_at from versions where proposal_id = $1 and version = $2', [id, version], c);
  if (!v) throw notFound();
  return v;
}
/** Names a person knows, for the history. */
const readable = (k: string) => (isSection(k) ? SECTION_TITLES[k] : fieldName(k));
const differences = (a: Version, b: Version) => [
  ...(Object.keys(b.intake) as (keyof Intake)[]).filter((k) => a.intake[k] !== b.intake[k]),
  ...SECTIONS.filter((k) => a.sections[k] !== b.sections[k]),
];

/** Refuses a write that started from an old version and shows what is there now. The screen keeps the person's own text. */
async function mustBeCurrent(c: Q, p: Row, base: number): Promise<Version> {
  const now = await getVersion(p.id, p.current_version, c);
  if (base === p.current_version) return now;
  const old = Number.isInteger(base) && base > 0 && base < p.current_version ? await getVersion(p.id, base, c) : null;
  const [by] = await q<{ name: string }>('select name from users where id = $1', [now.created_by], c);
  throw new AppError(409, `${by.name} changed this proposal after you opened it. Your change was not saved. Compare it with the current version and try again.`, 'stale',
    { current_version: p.current_version, changed_by: by.name, changed: old ? differences(old, now) : [], intake: now.intake, sections: now.sections });
}

/** Adds a version. Any new version goes back to draft, so an earlier approval no longer counts. */
async function addVersion(c: PoolClient, p: Row, u: User, intake: Intake, sections: Sections, ai: AiNotes, change: string): Promise<number> {
  const version = p.current_version + 1;
  await q('insert into versions (proposal_id, version, intake, sections, ai, content_hash, change, created_by) values ($1, $2, $3, $4, $5, $6, $7, $8)', [p.id, version, intake, sections, ai, contentHash(intake, sections), change, u.id], c);
  await q("update proposals set current_version = $2, status = 'draft', updated_at = now() where id = $1", [p.id, version], c);
  await event(c, p.id, version, u.name, 'version', change);
  if (p.status === 'approved') await event(c, p.id, version, u.name, 'approval_cancelled', `Version ${p.current_version} was approved. Version ${version} needs a new approval.`);
  return version;
}

function readIntake(raw: unknown): Intake {
  const r = IntakeSchema.safeParse(raw);
  if (r.success) return r.data;
  const fields = Object.fromEntries(r.error.issues.map((x) => [x.path.join('.'), x.message]));
  throw new AppError(422, `Some answers cannot be read: ${Object.entries(fields).map(([k, m]) => `${k}: ${m}`).join(' ')}`, 'bad_input', { fields });
}

interface From { material: string; answers: AnswerPrints }
/** What each section was written from. Drafts from before this was noted are looked up in the version where the section was written. */
async function writtenFrom(id: string, v: Version, c?: Q): Promise<Partial<Record<AiSectionKey, From>>> {
  const out: Partial<Record<AiSectionKey, From>> = {}, missing: AiSectionKey[] = [];
  for (const k of AI_SECTIONS) {
    const material = v.ai.written_from?.[k], answers = v.ai.answers_from?.[k];
    if (material && answers) out[k] = { material, answers };
    if ((!material || !answers || NAMES.some((n) => !answers[n])) && v.sections[k].trim()) missing.push(k);
  }
  if (!missing.length) return out;
  const [all, used] = await Promise.all([
    q<Pick<Version, 'version' | 'intake' | 'sections' | 'change'>>('select version, intake, sections, change from versions where proposal_id = $1 and version <= $2 order by version', [id, v.version], c),
    q<{ section: string; body: string; base_version: number }>("select section, body, base_version from suggestions where proposal_id = $1 and status = 'used'", [id], c),
  ]);
  for (const k of missing) {
    let source: Intake | undefined, before = '';
    for (const x of all) {
      const suggestion = x.change === `Used a suggestion: ${SECTION_TITLES[k]}` && used.find((s) => s.section === k && s.body === x.sections[k]);
      if (suggestion) source = all.find((o) => o.version === suggestion.base_version)?.intake ?? x.intake;
      // Text that a person wrote into an empty section counts from there.
      else if (x.change.startsWith('AI draft') || (x.change.startsWith('AI rewrite') && x.change.endsWith(`: ${SECTION_TITLES[k]}`)) || (!before.trim() && x.sections[k].trim())) source = x.intake;
      before = x.sections[k];
    }
    if (source) out[k] = { material: v.ai.written_from?.[k] ?? materialHash(source), answers: { ...answerPrints(source), ...v.ai.answers_from?.[k] } };
  }
  return out;
}

/** Sections written from other answers or other material than what is there now. A person compares them once for each change and text. Nothing is rewritten. */
function sourceChanged(v: Version, from: Partial<Record<AiSectionKey, From>>): Flag[] {
  const material = materialHash(v.intake), answers = answerPrints(v.intake), what = new Set<string>();
  const old = AI_SECTIONS.filter((k) => {
    const f = from[k];
    if (!f || !v.sections[k].trim()) return false;
    const fields = [...ANSWERS.filter((a) => f.answers[a] && f.answers[a] !== answers[a]), ...(f.material !== material ? ['supporting_material'] : [])];
    fields.forEach((x) => what.add(x));
    return fields.length > 0;
  });
  if (!old.length) return [];
  const text = createHash('sha256').update(old.map((k) => v.sections[k]).join('|')).digest('hex'), where = `Compare it with: ${old.map((k) => SECTION_TITLES[k]).join(', ')}. Is everything still right?`;
  // The message and the id for changed material alone stay as they were, so earlier confirmations still count.
  if (what.size === 1 && what.has('supporting_material')) return [flag('general', 'material_changed', 'confirm', `The supporting material changed after this text was written. ${where}`, '', material + text)];
  const now = [...ANSWERS, 'supporting_material'].filter((x) => what.has(x));
  // The names are only part of the id when one of them changed, for the same reason.
  const key = NAMES.some((n) => what.has(n)) ? answers : workPrints(v.intake);
  return [flag('general', 'answers_changed', 'confirm', `These answers changed after this text was written: ${now.map(fieldName).join(', ')}. ${where}`, '', JSON.stringify([key, material]) + text)];
}

export interface Review { gaps: Gap[]; flags: (Flag & { confirmed_by: string | null })[]; ready: boolean }
async function review(id: string, v: Version, c?: Q): Promise<Review> {
  const from = await writtenFrom(id, v, c);
  const done = await q<{ flag_id: string; name: string }>('select f.flag_id, u.name from confirmations f join users u on u.id = f.confirmed_by where f.proposal_id = $1', [id], c);
  const names = new Map(done.map((d) => [d.flag_id, d.name]));
  const gaps = findGaps(v.intake);
  // Only "confirm" can be confirmed. A "block" must be corrected.
  const flags = [...sourceChanged(v, from), ...checkProposal(v.intake, v.sections, reviewQuestions(v.ai, v.intake), { about: questionsAbout(v.ai, v.intake), quotes: currentQuotes(v.ai, v.intake) })].map((f) => ({ ...f, confirmed_by: f.severity === 'confirm' ? names.get(f.id) ?? null : null }));
  return { gaps, flags, ready: !gaps.length && flags.every((f) => f.severity === 'confirm' && f.confirmed_by) };
}
async function mustBeReady(id: string, v: Version, c: Q) {
  const r = await review(id, v, c);
  if (r.ready) return;
  const open = r.flags.filter((f) => !f.confirmed_by);
  const blocked = open.filter((f) => f.severity === 'block').length;
  const parts = [r.gaps.length && `${r.gaps.length} missing answers`, blocked && `${blocked} problems to correct`, open.length - blocked && `${open.length - blocked} warnings to confirm`].filter(Boolean);
  throw new AppError(422, `Not ready yet: ${parts.join(', ')}.`, 'not_ready', { gaps: r.gaps, flags: open });
}

/** A daily limit that also holds when many requests arrive at once. */
async function countToday(c: PoolClient, type: string, limitName: string, fallback: number, what: string) {
  const set = process.env[limitName];
  const limit = set && /^\d+$/.test(set) ? Number(set) : fallback;
  await q('select pg_advisory_xact_lock(hashtext($1))', [type], c);
  const [{ n }] = await q<{ n: number }>("select count(*)::int as n from events where type = $1 and created_at > now() - interval '1 day'", [type], c);
  if (n >= limit) throw new AppError(429, `The limit of ${limit} ${what} in 24 hours is reached. Try again later.`, 'daily_limit');
}

// --- Writing ----------------------------------------------------------------------------------

/** Saves the answers first, even with gaps, so nothing typed is lost if writing fails. */
export async function createProposal(userId: string, rawIntake: unknown): Promise<{ id: string; ref: string; version: number }> {
  const intake = readIntake(rawIntake);
  const sections: Sections = { ...EMPTY_SECTIONS, next_steps: STANDARD_NEXT_STEPS };
  return tx(async (c) => {
    const u = await loadUser(userId, c);
    const [p] = await q<{ id: string; ref: string }>('insert into proposals (created_by) values ($1) returning id, ref', [u.id], c);
    await q("insert into versions (proposal_id, version, intake, sections, ai, content_hash, change, created_by) values ($1, 1, $2, $3, $4, $5, 'Created', $6)", [p.id, intake, sections, NO_AI, contentHash(intake, sections), u.id], c);
    await event(c, p.id, 1, u.name, 'version', 'Created');
    return { ...p, version: 1 };
  });
}

export async function saveEdit(userId: string, id: string, base: number, edit: { intake?: Record<string, unknown>; sections?: Partial<Sections> }): Promise<{ version: number; changed: boolean }> {
  for (const [k, v] of Object.entries(edit.sections ?? {})) if (!isSection(k) || typeof v !== 'string' || v.length > 10000 || v.includes('\0')) throw new AppError(422, 'A section is unknown, too long, or contains a character that cannot be saved.', 'bad_input');
  return tx(async (c) => {
    const u = await loadUser(userId, c), p = await lock(c, id), now = await mustBeCurrent(c, p, base);
    const intake = readIntake({ ...now.intake, ...edit.intake });
    const sections = { ...now.sections, ...edit.sections };
    // Saving without a change adds nothing and does not cancel an approval.
    // Neither does clearing hidden numbers that an older version of the app had saved.
    const same = IntakeSchema.safeParse(now.intake);
    if (contentHash(intake, sections) === contentHash(same.success ? same.data : now.intake, now.sections)) return { version: base, changed: false };
    const what = differences(now, { ...now, intake, sections });
    return { version: await addVersion(c, p, u, intake, sections, now.ai, `Edited: ${what.map(readable).join(', ')}`), changed: true };
  });
}

/** Counts the request, runs the writer outside any transaction, and logs a failure. */
async function runWriter<T>(userId: string, id: string, base: number, what: string, work: (v: Version, log: LogCall) => Promise<T>): Promise<T> {
  const begin = () => tx(async (c) => {
    const user = await loadUser(userId, c), p = await lock(c, id), version = await mustBeCurrent(c, p, base);
    stopIfMissing(version.intake);
    await countToday(c, 'ai_request', 'DAILY_GENERATION_LIMIT', 40, 'AI drafts');
    await event(c, id, base, user.name, 'ai_request', `${what} requested`);
    return { u: user, v: version };
  });
  const { u, v } = await begin().catch(async (e) => {
    // Refused requests are not in the history by themselves. This one is, so the proposal page can say why there is no draft.
    if (e instanceof AppError && e.code === 'daily_limit') await loadUser(userId, pool()).then((x) => event(pool(), id, base, x.name, 'ai_failed', `${what} failed. ${e.message}`, false, { code: e.code })).catch(() => {});
    throw e;
  });
  const calls: Call[] = [];
  // To the server log at once, and to the history afterwards, so the cost is known even if the database fails.
  const log: LogCall = (call) => { calls.push(call); console.log(JSON.stringify({ at: 'claude_call', proposal: id, ...call })); };
  try { return await work(v, log); } catch (e) {
    const reason = e instanceof AppError ? String(e.extra.reason ?? e.message) : 'Unexpected error';
    await event(pool(), id, base, u.name, 'ai_failed', `${what} failed. ${e instanceof AppError ? e.message : 'Nothing was changed.'}`, false, { reason, code: e instanceof AppError ? e.code : 'ai_failed' }).catch(() => {});
    throw e;
  } finally {
    for (const call of calls) {
      const tokens = call.input_tokens === null ? 'tokens unknown' : `${call.input_tokens} tokens in, ${call.output_tokens} tokens out`;
      await event(pool(), id, base, 'system', 'ai_call', `Claude call, ${call.model}, ${tokens}${call.result === 'end_turn' ? '' : `, result: ${call.result}`}`, call.result === 'end_turn', call).catch(() => {});
    }
  }
}

export type Written = { saved: 'version'; version: number } | { saved: 'suggestion'; suggestions: string[] };
async function keep(userId: string, id: string, base: number, text: Partial<Sections>, ai: AiNotes, change: string): Promise<Written> {
  return tx(async (c) => {
    const u = await loadUser(userId, c), p = await lock(c, id);
    if (p.current_version === base) {
      const now = await getVersion(id, base, c);
      const whole = AI_SECTIONS.every((k) => k in text);
      const notes: AiNotes = {
        // Text that was simulated before stays marked, unless a full draft replaced all of it.
        simulated: ai.simulated || (!whole && now.ai.simulated),
        // A new full draft replaces the old questions, because the text they were about is gone. A rewrite of one section adds to them.
        questions: whole ? ai.questions : [...new Set([...now.ai.questions, ...ai.questions])],
        material_used: [...now.ai.material_used.filter((m) => !(m.section in text)), ...ai.material_used],
        written_from: { ...now.ai.written_from, ...ai.written_from },
        answers_from: { ...now.ai.answers_from, ...ai.answers_from },
        asked_about: whole ? ai.asked_about : { ...now.ai.asked_about, ...ai.asked_about },
      };
      return { saved: 'version', version: await addVersion(c, p, u, now.intake, { ...now.sections, ...text }, notes, change) };
    }
    // Someone edited while the text was being written. Their edit stays, and the new text waits as a suggestion.
    const suggestions: string[] = [];
    for (const [section, body] of Object.entries(text)) {
      const notes = { ...ai, material_used: ai.material_used.filter((m) => m.section === section), written_from: { [section]: ai.written_from?.[section as AiSectionKey] }, answers_from: { [section]: ai.answers_from?.[section as AiSectionKey] } };
      const [s] = await q<{ id: string }>('insert into suggestions (proposal_id, base_version, section, body, ai, created_by) values ($1, $2, $3, $4, $5, $6) returning id', [id, base, section, body, notes, u.id], c);
      suggestions.push(s.id);
    }
    await event(c, id, p.current_version, u.name, 'suggestion', `${change}, kept as a suggestion because someone edited meanwhile`);
    return { saved: 'suggestion', suggestions };
  });
}

/** `use` is for tests only. */
export async function generateDraft(userId: string, id: string, base: number, use?: Model): Promise<Written> {
  const d = await runWriter(userId, id, base, 'AI draft', (v, log) => writeDraft(v.intake, use, log));
  const text = Object.fromEntries(AI_SECTIONS.map((k) => [k, d.sections[k]])) as Partial<Sections>;
  return keep(userId, id, base, text, d, d.simulated ? 'AI draft (simulated)' : 'AI draft');
}
export async function regenerateSection(userId: string, id: string, base: number, section: string, instruction = '', use?: Model): Promise<Written> {
  const d = await runWriter(userId, id, base, `AI rewrite, ${readable(String(section).slice(0, 40))},`, (v, log) => rewriteSection(v.intake, v.sections, section, instruction, use, log));
  return keep(userId, id, base, { [d.section]: d.text }, d, `AI rewrite${d.simulated ? ' (simulated)' : ''}: ${SECTION_TITLES[d.section]}`);
}

export async function decideSuggestion(userId: string, id: string, base: number, suggestionId: string, use: boolean): Promise<{ version: number }> {
  return tx(async (c) => {
    const u = await loadUser(userId, c), p = await lock(c, id), now = await mustBeCurrent(c, p, base);
    const [s] = isId(suggestionId) ? await q<{ section: AiSectionKey; body: string; ai: AiNotes; base_version: number }>("update suggestions set status = $3 where id = $1 and proposal_id = $2 and status = 'open' returning section, body, ai, base_version", [suggestionId, id, use ? 'used' : 'dismissed'], c) : [];
    if (!s) throw new AppError(409, 'This suggestion was already used or dismissed.', 'suggestion_closed');
    if (!use) { await event(c, id, base, u.name, 'suggestion', `Suggestion dismissed: ${SECTION_TITLES[s.section]}`); return { version: base }; }
    // A suggestion from before this was noted was written from the answers of the version it started from.
    const written = (await getVersion(id, s.base_version, c)).intake;
    const ai: AiNotes = { simulated: s.ai.simulated || now.ai.simulated, questions: [...new Set([...now.ai.questions, ...s.ai.questions])], material_used: [...now.ai.material_used.filter((m) => m.section !== s.section), ...s.ai.material_used], written_from: { ...now.ai.written_from, [s.section]: s.ai.written_from?.[s.section] ?? materialHash(written) }, answers_from: { ...now.ai.answers_from, [s.section]: { ...answerPrints(written), ...s.ai.answers_from?.[s.section] } }, asked_about: { ...now.ai.asked_about, ...s.ai.asked_about } };
    return { version: await addVersion(c, p, u, now.intake, { ...now.sections, [s.section]: s.body }, ai, `Used a suggestion: ${SECTION_TITLES[s.section]}`) };
  });
}

// --- Review and approval ----------------------------------------------------------------------

export async function confirmFlag(userId: string, id: string, base: number, flagId: string): Promise<void> {
  await tx(async (c) => {
    const u = await loadUser(userId, c), p = await lock(c, id), now = await mustBeCurrent(c, p, base);
    const f = (await review(id, now, c)).flags.find((x) => x.id === flagId);
    if (!f) throw new AppError(409, 'This warning is no longer there. Reload the page.', 'flag_gone');
    if (f.severity === 'block') throw new AppError(422, 'This must be corrected. It cannot be confirmed.', 'must_correct');
    const added = await q('insert into confirmations (proposal_id, flag_id, confirmed_by) values ($1, $2, $3) on conflict do nothing returning flag_id', [id, flagId, u.id], c);
    if (added.length) await event(c, id, base, u.name, 'confirmed', `Confirmed: ${f.message}`, true, { flag_id: f.id, excerpt: f.excerpt });
  });
}

export async function submitProposal(userId: string, id: string, base: number): Promise<void> {
  await tx(async (c) => {
    const u = await loadUser(userId, c), p = await lock(c, id), now = await mustBeCurrent(c, p, base);
    if (p.status !== 'draft' && p.status !== 'changes_requested') throw new AppError(409, `This version is already ${p.status}.`, 'wrong_status');
    await mustBeReady(id, now, c);
    await q("update proposals set status = 'submitted', updated_at = now() where id = $1", [id], c);
    await event(c, id, base, u.name, 'submitted', 'Submitted for approval');
  });
}

async function decide(userId: string, id: string, base: number, decision: 'approved' | 'changes_requested', note: string, beforeCommit?: () => void) {
  await tx(async (c) => {
    const u = await loadUser(userId, c);
    mustBeApprover(u);
    const p = await lock(c, id), now = await mustBeCurrent(c, p, base);
    if (p.status !== 'submitted') throw new AppError(409, p.status === 'approved' ? 'This version is already approved.' : 'This version was not submitted for approval.', 'wrong_status');
    if (decision === 'approved') {
      if (p.created_by === u.id) throw new AppError(403, 'You created this proposal, so another person must approve it.', 'own_proposal');
      if (now.created_by === u.id) throw new AppError(403, 'You made the last change, so another person must approve it.', 'last_editor');
      await mustBeReady(id, now, c);
    }
    await q('insert into approvals (proposal_id, version, content_hash, approver_id, decision, note) values ($1, $2, $3, $4, $5, $6)', [id, base, now.content_hash, u.id, decision, note], c);
    await q('update proposals set status = $2, updated_at = now() where id = $1', [id, decision], c);
    await event(c, id, base, u.name, decision, decision === 'approved' ? `Approved version ${base}` : `Changes requested: ${note}`);
    beforeCommit?.();
  });
}
/** `beforeCommit` is only used to test a failure. The transaction is undone, so a half-saved approval cannot exist. */
export async function approveProposal(userId: string, id: string, base: number, beforeCommit?: () => void): Promise<void> {
  try { await decide(userId, id, base, 'approved', '', beforeCommit); } catch (e) {
    if (e instanceof AppError) throw e;
    const reason = (e as Error).message;
    console.error(JSON.stringify({ at: 'approve', proposal: id, message: reason }));
    await event(pool(), id, base, 'system', 'approval_failed', `The approval of version ${base} could not be saved${beforeCommit ? ' (simulated failure)' : ''}. Nothing was sent.`, false, { reason }).catch(() => {});
    throw new AppError(isDbDown(e) ? 503 : 500, 'The approval could not be saved. Nothing was sent to the client.', 'approval_failed');
  }
}
export async function requestChanges(userId: string, id: string, base: number, note: string) {
  const text = String(note ?? '').trim().slice(0, 2000);
  if (!text) throw new AppError(422, 'Say what should change.', 'bad_input');
  await decide(userId, id, base, 'changes_requested', text);
}

/** The approval for exactly this text. The hash is worked out again from what is stored now. */
async function mustBeApproved(c: Q, p: Row, v: Version): Promise<string> {
  const [a] = await q<{ id: string; content_hash: string }>("select id, content_hash from approvals where proposal_id = $1 and version = $2 and decision = 'approved' order by created_at desc limit 1", [p.id, v.version], c);
  if (p.status !== 'approved' || !a || a.content_hash !== contentHash(v.intake, v.sections)) throw new AppError(409, 'This version is not approved, so it cannot be sent.', 'not_approved');
  return a.id;
}

// --- Sending ----------------------------------------------------------------------------------

export interface ClientProposal { ref: string; version: number; simulated: boolean; prepared: Date; company_name: string; client_name: string; salesperson_name: string; sections: Sections; fee: ReturnType<typeof feeTerm>; timeline: ReturnType<typeof timelineTerm> }
/** Everything the client may see, and nothing else. The private budget and the call notes are not here. */
const forClient = (ref: string, v: Version): ClientProposal => ({
  ref, version: v.version, simulated: !!v.ai.simulated, prepared: v.created_at, company_name: v.intake.company_name, client_name: v.intake.client_name, salesperson_name: v.intake.salesperson_name,
  sections: v.sections, fee: feeTerm(v.intake), timeline: timelineTerm(v.intake),
});
/** `beforeDocument` and `beforeRecord` are only used to test failures of the document and of the log. */
/** `drill` marks a test on purpose. `note` is kept with the result when a real sender was replaced, so nobody looks for an email that never left. */
export const TEST_NOTE = 'This was a test, and no email left.';
export interface SendTools { drill?: boolean; note?: string; makePdf: (p: ClientProposal) => Promise<Buffer>; send?: Sender; timeoutMs?: number; beforeDocument?: () => void; beforeRecord?: () => void }
export interface SendResult { status: 'sent'; reference: string; already: boolean }

/** After 2 minutes without a result, we do not know if the email left. */
async function markStale(c: Q, proposalId: string) {
  const stale = await q<{ id: string; version: number; detail: string }>("update deliveries set status = 'uncertain', detail = concat_ws(' ', nullif(detail, ''), 'No result was recorded within 2 minutes.'), updated_at = now() where proposal_id = $1 and status = 'sending' and updated_at < now() - interval '2 minutes' returning id, version, detail", [proposalId], c);
  for (const d of stale) await event(c, proposalId, d.version, 'system', 'send_uncertain', isTest(d.detail) ? `No result was recorded within 2 minutes. ${TEST_NOTE} Close it to continue.` : 'No result was recorded within 2 minutes. Check the Sent folder before trying again.', false);
}
/** The delivery holds a test that contacted nobody. */
export const isTest = (detail: string) => detail.includes(TEST_NOTE);
const testOpen = (reference: string) => new AppError(409, `${TEST_NOTE} Close the test with reference ${reference} before you send for real.`, 'test_open', { reference });
const uncertain = (reference: string, detail = '') => isTest(detail) ? testOpen(reference) : new AppError(409, `We do not know if the email left. Look for reference ${reference} in the Sent folder, then record what you found. Do not send it again before that.`, 'send_uncertain', { reference });

type Claim = { done: SendResult } | { problem: AppError } | { d: Delivery; attempt: number; v: Version; ref: string; actor: string };
async function claim(userId: string, id: string, base: number, { drill = false, note = '' }: SendTools): Promise<Claim> {
  return tx(async (c): Promise<Claim> => {
    const u = await loadUser(userId, c), p = await lock(c, id), v = await mustBeCurrent(c, p, base);
    await markStale(c, id);
    let [d] = await q<Delivery>(`select ${DELIVERY} from deliveries where proposal_id = $1 and version = $2`, [id, base], c);
    if (d?.status === 'sent') return { done: { status: 'sent', reference: d.reference, already: true } };
    // Returned, not thrown, so that a change to "uncertain" above is saved.
    if (d?.status === 'sending') return { problem: new AppError(409, 'This proposal is being sent now. Wait a moment.', 'sending', { reference: d.reference }) };
    if (d?.status === 'uncertain') return { problem: uncertain(d.reference, d.detail) };
    // An older email may still have left. Sending the new version now could give the client two different proposals.
    const [older] = await q<{ reference: string; detail: string }>("select reference, detail from deliveries where proposal_id = $1 and version <> $2 and status in ('sending', 'uncertain') order by version limit 1", [id, base], c);
    if (older) return { problem: isTest(older.detail) ? testOpen(older.reference) : new AppError(409, `We do not know yet if an earlier email left. Look for reference ${older.reference} in the Sent folder and record what you found. This version was not sent.`, 'earlier_unresolved', { reference: older.reference }) };
    const approval = await mustBeApproved(c, p, v);
    // Approved before this was checked. The mark must never reach the client.
    if (leftOut(v.intake, v.sections).length) return { problem: new AppError(422, 'A private detail was removed from this proposal, and the mark "[left out]" is still in the text. It was not sent.', 'left_out') };
    if (!drill && process.env.EMAIL_MODE === 'gmail' && isMadeUp(v.intake.client_email)) return { problem: new AppError(422, "This is a made-up address. Change the client's email first.", 'made_up_address') };
    await countToday(c, 'send_started', 'DAILY_EMAIL_LIMIT', 20, 'emails');
    if (d) [d] = await q<Delivery>(`update deliveries set status = 'sending', detail = $2, link_active = link_active or $2 = '', updated_at = now() where id = $1 returning ${DELIVERY}`, [d.id, note], c);
    else [d] = await q<Delivery>(`insert into deliveries (proposal_id, version, approval_id, recipient, reference, public_token, link_active, status, detail) values ($1, $2, $3, $4, $5, $6, $7 = '', 'sending', $7) returning ${DELIVERY}`,
      [id, base, approval, v.intake.client_email, `${p.ref}-V${base}`, randomBytes(24).toString('base64url'), note], c);
    // A test that contacts nobody leaves the client link as it was.
    const [{ attempt }] = await q<{ attempt: number }>('insert into delivery_attempts (delivery_id, attempt) select $1, coalesce(max(attempt), 0) + 1 from delivery_attempts where delivery_id = $1 returning attempt', [d.id], c);
    await event(c, id, base, u.name, 'send_started', `${note && 'Test, nothing is really sent. '}Sending to ${d.recipient}, reference ${d.reference}, attempt ${attempt}`);
    return { d, attempt, v, ref: p.ref, actor: u.name };
  });
}

/** Switches the link off, unless someone already gave the link to the client by hand. */
const LINK_IF_COPIED = "exists (select 1 from events e where e.proposal_id = deliveries.proposal_id and e.version = deliveries.version and e.type = 'link_copied')";
async function record(d: Delivery, attempt: number, actor: string, status: 'sent' | 'failed' | 'uncertain', detail: string, providerId: string | null = null) {
  await tx(async (c) => {
    await lock(c, d.proposal_id);
    await q('update delivery_attempts set outcome = $3, detail = $4, finished_at = now() where delivery_id = $1 and attempt = $2', [d.id, attempt, status, detail], c);
    // A known success always counts. Any other late result must not overwrite a newer attempt or a person's answer.
    await q(`update deliveries set status = $2, detail = $3, provider_id = coalesce($4, provider_id), updated_at = now(), link_active = case when $2 = 'failed' then ${LINK_IF_COPIED} when $6 then link_active else true end
      where id = $1 and ($2 = 'sent' or (status = 'sending' and $5 = (select max(attempt) from delivery_attempts where delivery_id = $1)))`, [d.id, status, detail, providerId, attempt, isTest(detail)], c);
    const say = { sent: `Email accepted for ${d.recipient}, reference ${d.reference}`, failed: `Not sent: ${detail}`, uncertain: isTest(detail) ? `Test result: ${detail}` : `We do not know if the email left: ${detail}` }[status];
    await event(c, d.proposal_id, d.version, actor, `send_${status}`, say, status === 'sent', { attempt, provider_id: providerId });
  });
}

export async function sendProposal(userId: string, id: string, base: number, tools: SendTools): Promise<SendResult> {
  const send = tools.send ?? currentSender();
  const got = await claim(userId, id, base, tools), note = tools.note ?? '';
  if ('done' in got) return got.done;
  if ('problem' in got) throw got.problem;
  const { d, attempt, v, ref, actor } = got;

  // The document is made and stored before the email. If anything fails here, nothing was sent.
  let pdf: Buffer, sha: string;
  try {
    tools.beforeDocument?.();
    const [old] = await q<{ pdf: Buffer | null }>('select pdf from deliveries where id = $1', [d.id]);
    pdf = old.pdf ?? await tools.makePdf(forClient(ref, v));
    sha = createHash('sha256').update(pdf).digest('hex');
    const mine = await q("update deliveries set pdf = $2, pdf_sha256 = $3, updated_at = now() where id = $1 and status = 'sending' and $4 = (select max(attempt) from delivery_attempts where delivery_id = $1) returning id", [d.id, pdf, sha, attempt]);
    if (!mine.length) throw new Error('this attempt took too long and was closed');
  } catch (e) {
    await record(d, attempt, actor, 'failed', `The document could not be made or saved (${(e as Error).message}).`).catch(() => {});
    throw new AppError(502, `The document could not be made or saved, so no email was sent. You can try again. Reference ${d.reference}.`, 'pdf_failed', { reference: d.reference });
  }

  const link = `${(process.env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, '')}/p/${d.public_token}`;
  let sentId: string;
  let timer: NodeJS.Timeout | undefined;
  try {
    const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('No answer in time')), tools.timeoutMs ?? 60000); });
    const r = await Promise.race([send({
      reference: d.reference, to: d.recipient, pdf, pdfSha256: sha, ...proposalEmail(forClient(ref, v), link, d.reference),
    }), late]);
    sentId = r.id;
  } catch (e) {
    const refused = e instanceof SendRefused;
    await record(d, attempt, actor, refused ? 'failed' : 'uncertain', [note, (e as Error).message].filter(Boolean).join(' ')).catch(() => {});
    if (refused) throw new AppError(502, `The email was refused and not sent. ${(e as Error).message}. You can try again.`, 'send_failed', { reference: d.reference });
    throw uncertain(d.reference, note);
  } finally { clearTimeout(timer); }

  try { tools.beforeRecord?.(); await record(d, attempt, actor, 'sent', '', sentId); } catch (e) {
    console.error(JSON.stringify({ at: 'record_sent', reference: d.reference, message: (e as Error).message }));
    throw new AppError(500, note ? `${TEST_NOTE} In a real case the result could not be saved at this point. Reference ${d.reference}.` : `The email went out, but this could not be saved. Do not send it again. Reference ${d.reference}.`, note ? 'test_open' : 'sent_not_logged', { reference: d.reference });
  }
  return { status: 'sent', reference: d.reference, already: false };
}

/** A person looked in the Sent folder. Finding the email proves that it left, not that the client received it. */
export async function resolveDelivery(userId: string, id: string, version: number, found: boolean): Promise<void> {
  await tx(async (c) => {
    const u = await loadUser(userId, c);
    await lock(c, id);
    await markStale(c, id);
    const [now] = await q<{ detail: string }>("select detail from deliveries where proposal_id = $1 and version = $2 and status = 'uncertain'", [id, version], c), test = !!now && isTest(now.detail);
    if (test && found) throw new AppError(409, `${TEST_NOTE} It cannot be marked as sent. Close the test instead.`, 'only_a_test');
    const detail = test ? `${u.name} closed the test. ${TEST_NOTE}` : found ? `${u.name} found it in the Sent folder. This proves it left, not that it was received.` : `${u.name} did not find it in the Sent folder.`;
    const [d] = await q<{ id: string }>(`update deliveries set status = $3, detail = $4, updated_at = now(), link_active = case when $3 = 'failed' then ${LINK_IF_COPIED} else true end where proposal_id = $1 and version = $2 and status = 'uncertain' returning id`, [id, version, found ? 'sent' : 'failed', detail], c);
    if (!d) throw new AppError(409, 'There is no uncertain email to resolve for this version.', 'nothing_to_resolve');
    await event(c, id, version, u.name, 'send_resolved', detail);
  });
}

/** For when the email does not work. Logged as copied, never as received. */
export async function copyLink(userId: string, id: string, version: number): Promise<{ token: string }> {
  return tx(async (c) => {
    const u = await loadUser(userId, c);
    const p = await lock(c, id);
    const [d] = await q<{ public_token: string; link_active: boolean }>('select public_token, link_active from deliveries where proposal_id = $1 and version = $2', [id, version], c);
    if (!d) throw new AppError(409, 'There is no link yet. Send the approved proposal first.', 'no_link');
    // The link is off only if the client never got it. A replaced version must not be shared for the first time.
    if (version !== p.current_version && !d.link_active) throw new AppError(409, `Version ${version} was never sent and is no longer the current version, so its link cannot be shared.`, 'old_version');
    await q('update deliveries set link_active = true where proposal_id = $1 and version = $2', [id, version], c);
    await event(c, id, version, u.name, 'link_copied', 'Link copied by hand. This does not mean the client received it.');
    return { token: d.public_token };
  });
}

// --- Reading ----------------------------------------------------------------------------------

/** The client page. Always the approved version that was sent, even if a newer draft exists. */
export async function readByLink(token: string): Promise<ClientProposal> {
  const [d] = await q<{ proposal_id: string; version: number; ref: string }>('select d.proposal_id, d.version, p.ref from deliveries d join proposals p on p.id = d.proposal_id where d.public_token = $1 and d.link_active', [String(token)]);
  if (!d) throw new AppError(404, 'This link does not work. Ask your contact at Koya Talent for a new one.', 'bad_link');
  return forClient(d.ref, await getVersion(d.proposal_id, d.version));
}

/** False when the link was shared by hand before a document was saved. */
export const linkHasPdf = async (token: string) => (await q('select 1 from deliveries where public_token = $1 and link_active and pdf is not null', [String(token)])).length > 0;
/** The exact bytes that were attached to the email. */
export async function pdfByLink(token: string): Promise<{ pdf: Buffer; reference: string }> {
  const [d] = await q<{ pdf: Buffer | null; reference: string }>('select pdf, reference from deliveries where public_token = $1 and link_active', [String(token)]);
  if (!d?.pdf) throw new AppError(404, 'This document is not available. Ask your contact at Koya Talent for a new link.', 'bad_link');
  return { pdf: d.pdf, reference: d.reference };
}
export async function deliveredPdf(id: string, version: number): Promise<{ pdf: Buffer; reference: string }> {
  const [d] = isId(id) && Number.isInteger(version) ? await q<{ pdf: Buffer | null; reference: string }>('select pdf, reference from deliveries where proposal_id = $1 and version = $2', [id, version]) : [];
  if (!d?.pdf) throw new AppError(404, 'No document was saved for this version.', 'not_found');
  return { pdf: d.pdf, reference: d.reference };
}
/** The current version as the client would see it. */
export async function previewProposal(id: string): Promise<{ proposal: ClientProposal; approved: boolean }> {
  const [p] = isId(id) ? await q<Row>('select id, ref, created_by, status, current_version from proposals where id = $1', [id]) : [];
  if (!p) throw notFound();
  return { proposal: forClient(p.ref, await getVersion(id, p.current_version)), approved: p.status === 'approved' };
}

export async function getProposal(id: string) {
  // An email without a result after 2 minutes becomes "uncertain" as soon as someone looks.
  if (isId(id)) await tx((c) => markStale(c, id));
  const [p] = isId(id) ? await q<Row>('select id, ref, created_by, status, current_version from proposals where id = $1', [id]) : [];
  if (!p) throw notFound();
  const v = await getVersion(id, p.current_version);
  const [r, deliveries, suggestions, events, approvals, people] = await Promise.all([
    review(id, v),
    q<Delivery & { simulated: boolean }>(`select ${DELIVERY}, exists (select 1 from simulated_outbox o where o.reference = deliveries.reference) as simulated from deliveries where proposal_id = $1 order by version desc`, [id]),
    q<{ id: string; section: SectionKey; body: string; base_version: number }>("select id, section, body, base_version from suggestions where proposal_id = $1 and status = 'open' order by created_at", [id]),
    q<{ type: string; ok: boolean; message: string; actor: string; version: number; created_at: Date; code: string | null }>("select type, ok, message, actor, version, created_at, detail->>'code' as code from events where proposal_id = $1 order by id desc limit 200", [id]),
    q<{ version: number; decision: 'approved' | 'changes_requested'; note: string; name: string; created_at: Date }>('select a.version, a.decision, a.note, u.name, a.created_at from approvals a join users u on u.id = a.approver_id where a.proposal_id = $1 order by a.created_at desc limit 20', [id]),
    q<{ id: string; name: string }>('select id, name from users where id = any($1)', [[p.created_by, v.created_by]]),
  ]);
  const name = (x: string) => people.find((u) => u.id === x)?.name ?? '';
  return { ...p, author: name(p.created_by), last_editor: name(v.created_by), current: v, quotes: currentQuotes(v.ai, v.intake), review: r, deliveries, suggestions, events, approvals };
}

/** The central log. */
export const listProposals = () => q<{ id: string; ref: string; status: Status; current_version: number; company_name: string; client_name: string; author: string; delivery: Delivery['status'] | null; simulated: boolean; open_reference: string | null; open_status: Delivery['status'] | null; updated_at: Date }>(
  `select p.id, p.ref, p.status, p.current_version, v.intake->>'company_name' as company_name, v.intake->>'client_name' as client_name, u.name as author,
     case when d.status = 'sending' and d.updated_at < now() - interval '2 minutes' then 'uncertain' else d.status end as delivery, exists (select 1 from simulated_outbox o where o.reference = d.reference) as simulated, p.updated_at,
     x.reference as open_reference, case when x.updated_at < now() - interval '2 minutes' then 'uncertain' else x.status end as open_status
   from proposals p join versions v on v.proposal_id = p.id and v.version = p.current_version join users u on u.id = p.created_by
   left join deliveries d on d.proposal_id = p.id and d.version = p.current_version
   left join lateral (select reference, status, updated_at from deliveries o where o.proposal_id = p.id and o.version <> p.current_version and o.status in ('sending', 'uncertain') order by o.version limit 1) x on true order by p.updated_at desc limit 200`);
