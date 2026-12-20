import { useState, type FormEvent, type ReactNode } from 'react';
import { addDays, addTalk, ago, duePeople, KINDS, lastContact, ok, parseTags, soonBirthdays, supabase, TIERS, today, updatePerson, weekStart, wishBirthday, type Person, type Talk, type Tip } from './data';
import { birthdaySoon, formatBirthday, parseBirthday } from './birthday';
import { go, useStore } from './App';

const title = (s: string) => s[0].toUpperCase() + s.slice(1);

// ---------- small shared pieces ----------
function Confirm({ label, question, onYes, danger, quiet }: { label: string; question: string; onYes: () => void; danger?: boolean; quiet?: boolean }) {
  const [asking, setAsking] = useState(false), { busy } = useStore();
  if (!asking) return <button type="button" className={quiet ? 'quiet' : danger ? 'danger' : ''} onClick={() => setAsking(true)}>{label}</button>;
  return <span className="confirm">{question} <button type="button" className="danger" disabled={busy} onClick={onYes}>Yes</button> <button type="button" onClick={() => setAsking(false)}>No</button></span>;
}

function LogForm({ person, kind = 'message', onDone }: { person: Person; kind?: string; onDone?: () => void }) {
  const { busy, save } = useStore(), [form, setForm] = useState({ kind, happened_on: today(), note: '' });
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (await save(() => addTalk({ person_id: person.id, ...form, note: form.note.trim() || null }))) { setForm({ kind, happened_on: today(), note: '' }); onDone?.(); }
  }
  return (
    <form className="log" onSubmit={submit}>
      <div className="row">
        <label>Type<select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>{KINDS.map((k) => <option key={k} value={k}>{title(k)}</option>)}</select></label>
        <label>Date<input type="date" required max={today()} value={form.happened_on} onChange={(e) => setForm({ ...form, happened_on: e.target.value })} /></label>
      </div>
      <label>Note<textarea rows={3} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label>
      <div className="row"><button className="primary" disabled={busy}>Log it</button>{onDone && <button type="button" onClick={onDone}>Cancel</button>}</div>
    </form>
  );
}

// ---------- Due ----------
export function DuePage() {
  const { data } = useStore(), due = duePeople(data.people), birthdays = soonBirthdays(data.people);
  return (
    <>
      <h1>Due</h1>
      {birthdays.length > 0 && <section className="birthdays"><h2>🎂 Upcoming birthdays</h2><ul>{birthdays.map((p) => <BirthdayRow key={p.id} p={p} />)}</ul></section>}
      {!data.people.length ? <p className="empty">Nobody here yet. <a href="#/add">Add the first person</a> you want to stay in touch with.</p>
        : !due.length ? <p className="empty">All caught up today. ✨</p>
        : <ul className="cards">{due.map((p) => <DueCard key={p.id} p={p} />)}</ul>}
    </>
  );
}

function BirthdayRow({ p }: { p: Person }) {
  const { busy, save } = useStore();
  return (
    <li>
      <div><a href={`#/person/${p.id}`}><b>{p.name}</b></a> <span className={p.days_to_birthday! <= 1 ? 'soon' : 'muted'}>{birthdaySoon(p)}</span>
        <div className="small">{p.birthday_plan ? <>🎁 {p.birthday_plan}</> : <a href={`#/person/${p.id}`} className="muted">🎁 No plan yet, add one</a>}</div></div>
      <button disabled={busy} onClick={() => save(() => wishBirthday(p))}>✅ Wished</button>
    </li>
  );
}

function DueCard({ p }: { p: Person }) {
  const { busy, save } = useStore(), [noting, setNoting] = useState(false), starter = (p.working_on || p.details)?.split('\n')[0];
  const done = () => save(async () => {
    // The key stops a second "Done" on the same day, also when the first one came from Telegram.
    try { await addTalk({ person_id: p.id, kind: 'message', happened_on: today(), dedupe_key: `done:${p.id}:${today()}` }); }
    catch (e) { if ((e as { code?: string }).code !== '23505') throw e; }
  });
  return (
    <li className="card">
      <h2><a href={`#/person/${p.id}`}>{p.name}</a></h2>
      <p className="muted">{[p.role, lastContact(p)].filter(Boolean).join(' · ')}</p>
      {p.next_step && <p><b>Next:</b> {p.next_step}{p.next_step_due && ` (by ${p.next_step_due})`}</p>}
      {starter && <p><b>Ask about:</b> {starter}</p>}
      {noting ? <LogForm person={p} onDone={() => setNoting(false)} /> : (
        <div className="row">
          <button className="primary" disabled={busy} onClick={done}>Done</button>
          <button disabled={busy} onClick={() => save(() => updatePerson(p.id, { snoozed_until: addDays(today(), 3) }))}>Snooze 3 days</button>
          <button onClick={() => setNoting(true)}>Note</button>
          {p.next_step && <button disabled={busy} onClick={() => save(() => updatePerson(p.id, { next_step: null, next_step_due: null }))}>Next step finished</button>}
        </div>
      )}
    </li>
  );
}

// ---------- People ----------
const saved = { q: '', tier: '', tag: '', sort: 'name' }; // keeps the filters while you look at someone and come back

export function PeoplePage() {
  const { data } = useStore(), [f, setF] = useState({ ...saved });
  const set = (v: Partial<typeof saved>) => setF(Object.assign(saved, { ...f, ...v }) && { ...saved });
  const tags = [...new Set(data.people.flatMap((p) => p.tags))].sort(), q = f.q.trim().toLowerCase();
  const list = data.people.filter((p) => (f.tier === 'archived' ? p.archived : !p.archived && (!f.tier || p.tier === f.tier)) && (!f.tag || p.tags.includes(f.tag))
    && (!q || [p.name, p.nickname, p.role, p.how_met, p.where_met, p.working_on, p.details, ...p.tags].some((v) => v?.toLowerCase().includes(q))));
  if (f.sort === 'contact') list.sort((a, b) => (b.last_contact_on ?? '').localeCompare(a.last_contact_on ?? ''));
  if (f.sort === 'overdue') list.sort((a, b) => b.urgency - a.urgency);
  return (
    <>
      <h1>People</h1>
      <div className="filters">
        <label className="wide">Search<input type="search" value={f.q} onChange={(e) => set({ q: e.target.value })} /></label>
        <label>Tier<select value={f.tier} onChange={(e) => set({ tier: e.target.value })}><option value="">All</option>{TIERS.map((t) => <option key={t} value={t}>{title(t)}</option>)}<option value="archived">Archived</option></select></label>
        <label>Tag<select value={tags.includes(f.tag) ? f.tag : ''} onChange={(e) => set({ tag: e.target.value })}><option value="">All</option>{tags.map((t) => <option key={t}>{t}</option>)}</select></label>
        <label>Sort by<select value={f.sort} onChange={(e) => set({ sort: e.target.value })}><option value="name">Name</option><option value="contact">Last contact</option><option value="overdue">Most overdue</option></select></label>
      </div>
      {list.length ? <ul className="list">{list.map((p) => (
        <li key={p.id}><a href={`#/person/${p.id}`}><span><b>{p.name}</b>{p.nickname && ` (${p.nickname})`}{p.role && <span className="muted"> · {p.role}</span>}</span><span className="muted small">{lastContact(p)}{p.days_to_birthday != null && p.days_to_birthday <= 7 && !p.archived && <span className="badge plain" title={birthdaySoon(p)}>🎂 {p.days_to_birthday ? p.days_to_birthday + 'd' : 'today'}</span>}{p.is_due && <span className="badge">due</span>}</span></a></li>
      ))}</ul> : <p className="empty">{data.people.length ? 'Nobody matches.' : 'Nobody here yet.'}</p>}
    </>
  );
}

// ---------- One person ----------
type FieldType = 'text' | 'area' | 'date' | 'number' | 'tier' | 'tags' | 'bday';
type FieldKey = 'name' | 'nickname' | 'role' | 'how_met' | 'met_on' | 'working_on' | 'contact_handle' | 'tier' | 'cadence_days' | 'next_step' | 'next_step_due' | 'snoozed_until' | 'tags' | 'birthday' | 'birthday_plan';
type FieldDef = { key: FieldKey; label: string; type: FieldType; hint?: string };
const F: Record<FieldKey, FieldDef> = {
  name: { key: 'name', label: 'Name', type: 'text' }, nickname: { key: 'nickname', label: 'Nickname', type: 'text' }, role: { key: 'role', label: 'Role', type: 'text', hint: 'MAE year 3, robotics team' },
  tier: { key: 'tier', label: 'Tier', type: 'tier' }, tags: { key: 'tags', label: 'Tags', type: 'tags', hint: 'robotics, startup' },
  working_on: { key: 'working_on', label: 'Notes', type: 'area', hint: "What they're working on, what they care about, small details worth remembering" },
  how_met: { key: 'how_met', label: 'How you met', type: 'text', hint: 'Robotics intro meeting, at the atrium' }, met_on: { key: 'met_on', label: 'Date', type: 'date' },
  next_step: { key: 'next_step', label: 'Next step', type: 'text', hint: 'Send him the actuator paper' }, next_step_due: { key: 'next_step_due', label: 'By', type: 'date' },
  contact_handle: { key: 'contact_handle', label: 'Contact', type: 'text', hint: 'Telegram, WhatsApp, WeChat or email' },
  birthday: { key: 'birthday', label: 'Birthday', type: 'bday', hint: '14 Mar, or 14 Mar 2005 with the year' },
  birthday_plan: { key: 'birthday_plan', label: 'Plan', type: 'area', hint: 'What will you do? e.g. dinner and a book on control systems' },
  cadence_days: { key: 'cadence_days', label: 'Remind every (days)', type: 'number', hint: 'Empty = the tier default' }, snoozed_until: { key: 'snoozed_until', label: 'Snoozed until', type: 'date' },
};
// Turns a form's text into column values. The birthday text fills three columns.
function toValues(k: FieldKey, s: string): Record<string, unknown> {
  if (k !== 'birthday') return { [k]: fromText(F[k].type, s) };
  const b = s.trim() ? parseBirthday(s) : null;
  return { birthday_month: b?.birthday_month ?? null, birthday_day: b?.birthday_day ?? null, birth_year: b?.birth_year ?? null, birthday_wished_year: null };
}
const badBirthday = (s: string | undefined) => !!s?.trim() && !parseBirthday(s);
const asText = (v: unknown) => Array.isArray(v) ? v.join(', ') : v == null ? '' : String(v);
const fromText = (type: FieldType, s: string) => type === 'tags' ? parseTags(s) : !s.trim() ? null : type === 'number' ? Number(s) : s.trim();
const nice = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function Input({ def, value, onChange, autoFocus }: { def: FieldDef; value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  const common = { value, autoFocus, required: def.key === 'name', placeholder: def.hint, onChange: (e: { target: { value: string } }) => onChange(e.target.value) };
  if (def.type === 'tier') return <select {...common}>{TIERS.map((t) => <option key={t} value={t}>{title(t)}</option>)}</select>;
  if (def.type === 'area') return <textarea rows={5} {...common} />;
  if (def.type === 'date') return <input type="date" {...common} />;
  if (def.type === 'number') return <input type="number" min={1} max={3650} step={1} {...common} />;
  return <input type="text" maxLength={def.key === 'name' ? 120 : undefined} {...common} />;
}

// One card per topic. "Edit" opens all of its fields at once, and one Save stores them together.
function Block({ p, heading, fields, children, empty, extra }: { p: Person; heading?: string; fields: FieldKey[]; children: ReactNode; empty: boolean; extra?: ReactNode }) {
  const { busy, save } = useStore(), [draft, setDraft] = useState<Record<string, string> | null>(null);
  const open = () => setDraft(Object.fromEntries(fields.map((k) => [k, k === 'birthday' ? formatBirthday(p) : asText(p[k])])));
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (badBirthday(draft!.birthday)) return;
    if (await save(() => updatePerson(p.id, Object.assign({}, ...fields.map((k) => toValues(k, draft![k])))))) setDraft(null);
  }
  return (
    <section className="card block">
      {(heading || !draft) && <div className="block-head">{heading && <h2>{heading}</h2>}{!draft && !empty && <button type="button" className="small-btn" onClick={open}>Edit</button>}</div>}
      {draft ? (
        <form onSubmit={submit}>
          <div className="block-fields">{fields.map((k, i) => <label key={k} className={F[k].type === 'area' ? 'full' : ''}>{F[k].label}<Input def={F[k]} value={draft[k]} autoFocus={i === 0} onChange={(v) => setDraft({ ...draft, [k]: v })} />
            {k === 'birthday' && badBirthday(draft[k]) && <span className="field-error">Write it like 14 Mar, or 14 Mar 2005.</span>}</label>)}</div>
          <div className="row"><button className="primary" disabled={busy}>Save</button><button type="button" onClick={() => setDraft(null)}>Cancel</button></div>
        </form>
      ) : empty ? <button type="button" className="add-link" onClick={open}>+ Add {(heading ?? F[fields[0]].label).toLowerCase()}</button> : <>{children}{extra}</>}
    </section>
  );
}

export function PersonPage({ id }: { id: string }) {
  const { data, busy, save } = useStore(), p = data.people.find((x) => x.id === id), talks = data.talks.filter((t) => t.person_id === id);
  if (!p) return <p className="empty">This person isn't here any more. <a href="#/people">See everyone</a></p>;
  const s = data.settings, tierDays = { close: s.close_days, regular: s.regular_days, light: s.light_days }[p.tier];
  const snoozed = p.snoozed_until && p.snoozed_until > today();
  const status = p.archived ? 'archived, no reminders' : p.is_due ? 'due now' : snoozed ? `snoozed until ${nice(p.snoozed_until!)}` : `next reminder ${nice(p.due_on)}`;
  return (
    <>
      <p><a href="#/people">← People</a></p>
      <div className="person-head">
        <Block p={p} fields={['name', 'nickname', 'role', 'tier', 'tags']} empty={false}>
          <h1>{p.name}{p.nickname && <span className="muted nick"> ({p.nickname})</span>}</h1>
          {p.role && <p className="role">{p.role}</p>}
          <div className="chips"><span className={`chip tier-${p.tier}`}>{title(p.tier)}</span>{p.tags.map((t) => <span key={t} className="chip">{t}</span>)}{p.archived && <span className="chip">archived</span>}</div>
          <p className="muted small">{lastContact(p)} · {status}</p>
        </Block>
        <div className="person-actions">
          {p.archived ? <button disabled={busy} onClick={() => save(() => updatePerson(p.id, { archived: false }))}>Bring back</button>
            : <Confirm label="Archive" question="Stop reminders?" onYes={() => save(() => updatePerson(p.id, { archived: true }))} />}
          <Confirm label="Delete" danger question={`Delete ${p.name} and their history for good?`} onYes={async () => { if (await save(() => ok(supabase.from('people').delete().eq('id', p.id).select('id').single()))) go('people'); }} />
        </div>
      </div>
      <div className="columns">
        <div className="stack-blocks">
          <Block p={p} heading="Notes" fields={['working_on']} empty={!p.working_on}><p className="notes">{p.working_on}</p></Block>
          <Block p={p} heading="Next step" fields={['next_step', 'next_step_due']} empty={!p.next_step}
            extra={<button type="button" className="small-btn" disabled={busy} onClick={() => save(() => updatePerson(p.id, { next_step: null, next_step_due: null }))}>Mark done</button>}>
            <p>{p.next_step}{p.next_step_due && <span className="muted"> · by {nice(p.next_step_due)}</span>}</p>
          </Block>
          <Block p={p} heading="Birthday" fields={['birthday', 'birthday_plan']} empty={!p.birthday_month}
            extra={p.days_to_birthday != null && p.days_to_birthday <= 7 && !p.birthday_wished && !p.archived ? <button type="button" className="small-btn" disabled={busy} onClick={() => save(() => wishBirthday(p))}>✅ Wished</button> : null}>
            <p>{formatBirthday(p)} <span className={p.days_to_birthday! <= 7 ? 'soon' : 'muted'}>· {birthdaySoon(p)}{p.birthday_wished && ', wished ✓'}</span></p>
            <p className={p.birthday_plan ? 'notes' : 'muted'}>🎁 {p.birthday_plan || 'No plan yet'}</p>
          </Block>
          <Block p={p} heading="How you met" fields={['how_met', 'met_on']} empty={!p.how_met && !p.met_on}>
            <p>{p.how_met || <span className="muted">No story yet</span>}{p.met_on && <span className="muted"> · {nice(p.met_on)}</span>}</p>
          </Block>
          <Block p={p} heading="Keeping in touch" fields={['contact_handle', 'cadence_days', 'snoozed_until']} empty={false}>
            <p>Reminder every {p.cadence_days ?? tierDays} days{!p.cadence_days && <span className="muted"> ({p.tier} default)</span>}</p>
            {snoozed && <p>Snoozed until {nice(p.snoozed_until!)}</p>}
            <p>{p.contact_handle ? <>Contact: {p.contact_handle}</> : <span className="muted">No contact saved</span>}</p>
          </Block>
        </div>
        <section>
          <h2>Log a conversation</h2><LogForm person={p} kind="coffee" />
          <h2>History</h2>
          {talks.length ? <ol className="timeline">{talks.map((t) => <TalkItem key={t.id} t={t} />)}</ol> : <p className="muted">Nothing logged yet.</p>}
        </section>
      </div>
    </>
  );
}

function TalkItem({ t }: { t: Talk }) {
  const { busy, save } = useStore(), [note, setNote] = useState<string | null>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (await save(() => ok(supabase.from('interactions').update({ note: note!.trim() || null }).eq('id', t.id).select('id').single()))) setNote(null);
  }
  return (
    <li>
      <div className="muted small">{t.happened_on} · {t.kind} · {ago(t.happened_on)}</div>
      {note !== null ? <form onSubmit={submit}><textarea rows={3} autoFocus aria-label="Note" value={note} onChange={(e) => setNote(e.target.value)} /><div className="row"><button className="primary" disabled={busy}>Save</button><button type="button" onClick={() => setNote(null)}>Cancel</button></div></form>
        : <>{t.note && <p>{t.note}</p>}<div className="row small"><button className="quiet" onClick={() => setNote(t.note ?? '')}>{t.note ? 'Edit note' : 'Add note'}</button><Confirm label="Delete" quiet question="Delete this entry?" onYes={() => save(() => ok(supabase.from('interactions').delete().eq('id', t.id).select('id').single()))} /></div></>}
    </li>
  );
}

// ---------- Add ----------
const ADD_MAIN: FieldKey[] = ['name', 'how_met', 'working_on', 'tier'], ADD_MORE: FieldKey[] = ['role', 'nickname', 'met_on', 'birthday', 'tags', 'next_step', 'next_step_due', 'contact_handle', 'cadence_days'];

export function AddPage() {
  const { busy, save } = useStore(), [form, setForm] = useState<Partial<Record<FieldKey, string>>>({ tier: 'regular', met_on: today() });
  async function submit(e: FormEvent) {
    e.preventDefault();
    let id = '';
    if (badBirthday(form.birthday)) return;
    const values = Object.assign({}, ...Object.entries(form).map(([k, v]) => toValues(k as FieldKey, v)));
    if (!form.birthday?.trim()) delete values.birthday_wished_year;
    if (await save(async () => { id = (await ok(supabase.from('people').insert(values).select('id').single())).id; })) go('person/' + id);
  }
  const input = (k: FieldKey) => <label key={k}>{k === 'met_on' ? 'Met on' : k === 'next_step_due' ? 'Next step by' : F[k].label}<Input def={F[k]} value={form[k] ?? ''} onChange={(v) => setForm({ ...form, [k]: v })} />
    {k === 'birthday' && badBirthday(form[k]) && <span className="field-error">Write it like 14 Mar, or 14 Mar 2005.</span>}</label>;
  return (
    <>
      <h1>Add someone</h1>
      <form className="stack" onSubmit={submit}>
        {ADD_MAIN.map(input)}
        <details><summary>More details</summary><div className="stack">{ADD_MORE.map(input)}</div></details>
        <button className="primary" disabled={busy}>Add</button>
      </form>
    </>
  );
}

// ---------- This week (same numbers as the Sunday message) ----------
export function WeekPage() {
  const { data } = useStore(), from = weekStart(today()), ids = new Set(data.talks.filter((t) => t.happened_on >= from && t.happened_on <= today()).map((t) => t.person_id));
  const part = (heading: string, people: Person[], none: string) => <section className="card"><h2>{heading}</h2>{people.length ? <ul className="plain">{people.map((p) => <li key={p.id}><a href={`#/person/${p.id}`}>{p.name}</a> <span className="muted small">{lastContact(p)}</span></li>)}</ul> : <p className="muted">{none}</p>}</section>;
  const talked = data.people.filter((p) => ids.has(p.id)), added = data.people.filter((p) => Date.parse(p.created_at) >= Date.parse(from + 'T00:00:00+08:00'));
  return (
    <>
      <h1>This week</h1><p className="muted">Since Monday, {from}</p>
      <div className="cards">{part(`Talked to ${talked.length}`, talked, 'Nobody yet this week.')}{part(`New people: ${added.length}`, added, 'Nobody new this week.')}{part('Most overdue', duePeople(data.people).slice(0, 3), 'Nobody is overdue.')}</div>
    </>
  );
}

// ---------- Tips ----------
const TIP_GROUPS: { key: Tip['category']; title: string; hint: string }[] = [
  { key: 'build', title: 'Build', hint: 'Habits that grow relationships' },
  { key: 'avoid', title: 'Avoid', hint: 'Habits that quietly hurt them' },
  { key: 'remember', title: 'Remember', hint: 'The mindset behind it all' },
];

export function TipsPage() {
  const { data, busy, save } = useStore(), [draft, setDraft] = useState<Record<string, string> | null>(null);
  const of = (c: string) => data.tips.filter((t) => t.category === c);
  // Editing shows each group as one text box with one tip per line, saved together in one step.
  const startEditing = () => setDraft(Object.fromEntries(TIP_GROUPS.map((g) => [g.key, of(g.key).map((t) => t.body).join('\n')])));
  async function submit(e: FormEvent) {
    e.preventDefault();
    const tips = TIP_GROUPS.flatMap((g) => draft![g.key].split('\n').map((l) => l.replace(/^\s*(?:[-•*]|\d+[.)])\s*/, '').trim()).filter(Boolean).map((body, i) => ({ category: g.key, body, sort_order: i + 1 })));
    if (await save(() => ok(supabase.rpc('replace_tips', { p_tips: tips })))) setDraft(null);
  }
  return (
    <form className="tips-page" onSubmit={submit}>
      <div className="page-head">
        <h1>Tips</h1>
        {draft ? <div className="row"><button className="primary" disabled={busy}>Save all</button><button type="button" onClick={() => setDraft(null)}>Cancel</button></div>
          : <button type="button" onClick={startEditing}>Edit tips</button>}
      </div>
      {draft && <p className="muted">One tip per line. Empty lines are ignored.</p>}
      <div className="tip-grid">
        {TIP_GROUPS.map((g) => (
          <section key={g.key} className={`card tip-card ${g.key}`}>
            <h2>{g.title}</h2>
            <p className="muted small">{g.hint}</p>
            {draft ? <textarea aria-label={`${g.title} tips`} rows={Math.max(6, draft[g.key].split('\n').length + 1)} value={draft[g.key]} onChange={(e) => setDraft({ ...draft, [g.key]: e.target.value })} />
              : of(g.key).length ? <ol>{of(g.key).map((t) => <li key={t.id}>{t.body}</li>)}</ol> : <p className="muted">No tips yet.</p>}
          </section>
        ))}
      </div>
    </form>
  );
}

// ---------- Settings ----------
export function SettingsPage() {
  const { data, busy, save } = useStore(), s = data.settings;
  const [days, setDays] = useState({ close_days: String(s.close_days), regular_days: String(s.regular_days), light_days: String(s.light_days) });
  const submit = (e: FormEvent) => { e.preventDefault(); save(() => ok(supabase.from('settings').update({ close_days: +days.close_days, regular_days: +days.regular_days, light_days: +days.light_days }).eq('owner_id', s.owner_id).select('owner_id').single())); };
  function backup() {
    const { telegram_chat_id: _, ...settings } = s;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ exported_at: new Date().toISOString(), people: data.people, interactions: data.talks, tips: data.tips, settings }, null, 2)], { type: 'application/json' }));
    a.download = `connections-backup-${today()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  return (
    <>
      <h1>Settings</h1>
      <section className="card"><h2>Telegram</h2><Telegram /></section>
      <section className="card"><h2>Reminder rhythm</h2>
        <form onSubmit={submit}><div className="row">{([['close_days', 'Close'], ['regular_days', 'Regular'], ['light_days', 'Light']] as const).map(([k, label]) => <label key={k}>{label}, every (days)<input type="number" min={1} max={3650} required value={days[k]} onChange={(e) => setDays({ ...days, [k]: e.target.value })} /></label>)}</div><button className="primary" disabled={busy}>Save</button></form>
      </section>
      <section className="card"><h2>Backup</h2><p>The free database has no automatic backups. Download a copy now and then.</p><button onClick={backup}>Download backup</button></section>
      <button onClick={() => supabase.auth.signOut({ scope: 'local' })}>Sign out</button>
    </>
  );
}

function Telegram() {
  const { data, reload } = useStore(), connected = !!data.settings.telegram_chat_id;
  const [state, setState] = useState<'idle' | 'working' | 'failed'>('idle'), [link, setLink] = useState('');
  async function connect() {
    setState('working'); setLink('');
    try {
      const code = await ok(supabase.rpc('telegram_link')) as string;
      // The database asks the bot to set itself up. Its name appears here once that worked.
      for (let i = 0; i < 12; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        const name = (await reload()).settings.bot_username;
        if (name) { setLink(`https://t.me/${name}?start=${code}`); return setState('idle'); }
      }
      setState('failed');
    } catch (e) { console.error(e); setState('failed'); }
  }
  return (
    <>
      <p>{connected ? `Connected ✓ Reminders arrive every day at 21:00 Hong Kong time.` : 'Not connected yet. Connect your chat to get the bot and the daily reminder.'}</p>
      {link ? <p><a className="button primary" href={link} target="_blank" rel="noreferrer">Open Telegram and press Start</a></p>
        : <button className={connected ? '' : 'primary'} disabled={state === 'working'} onClick={connect}>{state === 'working' ? 'Preparing the bot…' : connected ? 'Connect another chat' : 'Connect Telegram'}</button>}
      {state === 'failed' && <p className="error" role="alert">The bot didn't answer. Check that TELEGRAM_BOT_TOKEN is saved in Supabase, then try again.</p>}
    </>
  );
}
