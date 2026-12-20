// Everything the Telegram bot can do. One call to handleUpdate per message or button tap.
import { Api, InlineKeyboard } from 'grammy';
import type { Update } from 'grammy/types';
import { birthdaySoon, formatBirthday, parseBirthday } from './birthday.ts';
import { addDays, ago, birthdayAlerts, cut, type Db, duePeople, esc, isDate, KINDS, lastContact, ok, reminderMessage, type Row, send, TIERS, today } from './core.ts';

const HELP = `<b>Connections</b>
/add: add someone step by step
/add Ali | robotics intro | building a drone gimbal | close
/log Ali coffee, talked about his UROP
/who Ali: everything about them
/next Ali send the drone paper by 2027-01-10
/next Ali done: clear the next step
/due: who to reach out to now
/list, /list robotics, /list close
/snooze Ali 7: no reminders for 7 days
/edit Ali: change any detail
/tag Ali robotics startup
/archive Ali: stop reminders
/birthday Ali 14 Mar: set a birthday (year optional)
/birthdays: the next 30 days
/tips: networking tips
/cancel: stop what we're doing`;

const FIELDS: [string, string][] = [['name', 'Name'], ['nickname', 'Nickname'], ['role', 'Role'], ['working_on', 'Notes'], ['how_met', 'How you met'], ['met_on', 'Met on'], ['contact_handle', 'Contact'], ['tier', 'Tier'], ['cadence_days', 'Reminder every (days)'], ['next_step', 'Next step'], ['next_step_due', 'Next step date'], ['tags', 'Tags'], ['birthday', 'Birthday'], ['birthday_plan', 'Birthday plan']];
const BIRTHDAY_HINT = 'like 14 Mar, or 14 Mar 2005 with the year';
const DATE_FIELDS = ['met_on', 'next_step_due'];
const WHOLE_NAME = ['who', 'edit', 'archive']; // commands where everything after the command is the name
const EXAMPLE: Record<string, string> = { log: '/log Ali coffee, talked about his UROP', who: '/who Ali', next: '/next Ali send him the drone paper', snooze: '/snooze Ali 7', edit: '/edit Ali', tag: '/tag Ali robotics startup', archive: '/archive Ali', birthday: '/birthday Ali 14 Mar' };

export const parseTags = (s: string) => [...new Set(s.toLowerCase().split(/[\s,]+/).map((t) => t.replace(/^#+/, '')).filter(Boolean))];

// "Ali Khan coffee" → tries "Ali Khan coffee", then "Ali Khan", then "Ali". The longest known name wins.
export function findPeople(people: Row[], text: string, whole: boolean): { matches: Row[]; rest: string } {
  const words = [...text.matchAll(/\S+/g)];
  for (let n = whole ? words.length : Math.min(words.length, 6); n > 0; n--) {
    const end = words[n - 1].index! + words[n - 1][0].length;
    const q = text.slice(0, end).replace(/\s+/g, ' ').replace(/[,:;.]+$/, '').toLowerCase();
    if (!q) break;
    const names = (p: Row) => [p.name, p.nickname].filter(Boolean).map((s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim());
    // Exact name first, then the start of a word, then anywhere.
    for (const test of [(s: string) => s === q, (s: string) => (' ' + s).includes(' ' + q), (s: string) => s.includes(q)]) {
      const matches = people.filter((p) => names(p).some(test));
      if (matches.length) return { matches, rest: text.slice(end).trim() };
    }
    if (whole) break;
  }
  return { matches: [], rest: '' };
}

export function parseLog(rest: string): { kind: string; note: string | null } {
  const clean = rest.replace(/^[\s,:;-]+/, ''), m = clean.match(/^([a-z]+)(?![a-z0-9'])([\s\S]*)$/i);
  const kind = m && KINDS.includes(m[1].toLowerCase()) ? m[1].toLowerCase() : null;
  return { kind: kind ?? 'other', note: (kind ? m![2].replace(/^[\s,:;.-]+/, '') : clean).trim() || null };
}

export async function handleUpdate(update: Update, db: Db, api: Api): Promise<void> {
  const tap = update.callback_query, msg = update.message, chat = (tap?.message ?? msg)?.chat;
  if (!chat || chat.type !== 'private') return;
  const text = (msg?.text ?? '').trim();

  const owner: string | undefined = (await ok(db.from('settings').select('*').eq('telegram_chat_id', chat.id)))[0]?.owner_id;
  const code = text.match(/^\/start ([0-9a-f]{32})$/)?.[1];
  if (code) {
    if (await ok(db.rpc('pair_telegram', { p_code: code, p_chat: chat.id }))) await send(api, chat.id, 'Connected ✓ This chat is now linked to your account.\n\n' + HELP);
    else if (owner) await send(api, chat.id, 'This link was already used. Your chat is connected, so you can carry on.');
    return;
  }
  if (!owner) return; // strangers get no answer at all

  // Telegram repeats a message when an answer fails. Each one is handled once.
  const { error: seen } = await db.from('processed_updates').insert({ update_id: update.update_id });
  if (seen?.code === '23505') return;
  if (seen) throw seen;

  const bot = new Conversation(db, api, chat.id, owner);
  try {
    if (tap) await bot.tap(tap.data ?? '', tap.message);
    else if (!text) await bot.say('I can only read text messages.');
    else await bot.text(text);
  } catch (e) {
    console.error('update failed', e);
    await send(api, chat.id, "⚠️ Couldn't save or load that. Please try again.");
  } finally {
    if (tap) await api.answerCallbackQuery(tap.id).catch((e) => console.error('answerCallbackQuery failed', e));
  }
}

class Conversation {
  db: Db; api: Api; chat: number; owner: string;
  constructor(db: Db, api: Api, chat: number, owner: string) { this.db = db; this.api = api; this.chat = chat; this.owner = owner; }

  say(html: string, keyboard?: InlineKeyboard) { return send(this.api, this.chat, html, keyboard); }

  // ---- database helpers: every query is limited to the owner ----
  people(): Promise<Row[]> { return ok(this.db.from('people').select('*').eq('owner_id', this.owner).order('name')); }
  async person(id: string): Promise<Row | undefined> { return (await ok(this.db.from('people').select('*').eq('owner_id', this.owner).eq('id', id)))[0]; }
  async update(id: string, values: Row): Promise<Row> {
    const rows = await ok(this.db.from('people').update(values).eq('owner_id', this.owner).eq('id', id).select());
    if (!rows.length) throw new Error('person not found while saving');
    return rows[0];
  }
  async status(id: string): Promise<Row | undefined> { return (await ok(this.db.from('people_status').select('*').eq('owner_id', this.owner).eq('id', id)))[0]; }
  async session(): Promise<Row | undefined> {
    const s = (await ok(this.db.from('bot_sessions').select('*').eq('chat_id', this.chat)))[0];
    return s && Date.now() - Date.parse(s.updated_at) < 30 * 60e3 ? s : undefined;
  }
  setSession(flow: string, step: string | null, draft: Row) {
    return ok(this.db.from('bot_sessions').upsert({ chat_id: this.chat, flow, step, draft, updated_at: new Date().toISOString() }, { onConflict: 'chat_id' }));
  }
  clearSession() { return ok(this.db.from('bot_sessions').delete().eq('chat_id', this.chat)); }
  // Used after something was saved: a problem here must not be reported as "couldn't save".
  async quietly(p: Promise<unknown>) { try { await p; return true; } catch (e) { console.error('follow-up step failed', e); return false; } }

  // ---- typed messages ----
  async text(text: string): Promise<void> {
    const cmd = text.match(/^\/([a-z]+)(?:@\w+)?(?:\s+([\s\S]*))?$/i);
    if (!cmd) {
      const s = await this.session();
      return s && s.flow !== 'pick' && s.flow !== 'offer' ? this.answer(s, text) : this.say("I didn't understand that. Try /help, or /log followed by a name.");
    }
    await this.clearSession();
    const name = cmd[1].toLowerCase(), args = (cmd[2] ?? '').trim(), whole = WHOLE_NAME.includes(name);
    if (name === 'start' || name === 'help') return this.say(HELP);
    if (name === 'cancel') return this.say('OK, stopped.');
    if (name === 'add') return this.add(args);
    if (name === 'list') return this.list(args);
    if (name === 'tips') return this.tips();
    if (name === 'birthdays') return this.birthdays();
    if (name === 'due') { const m = reminderMessage(await duePeople(this.db, this.owner), await birthdayAlerts(this.db, this.owner), 10); return this.say(m.html, m.keyboard); }
    if (!EXAMPLE[name]) return this.say("I don't know that command. /help shows all of them.");
    if (!args) return this.say(`Who? For example: ${EXAMPLE[name]}`);

    const { matches, rest } = findPeople(await this.people(), args, whole);
    if (matches.length === 1) return this.run(name, matches[0], rest);
    // The short code ties the buttons to this question, so old buttons can't answer a newer one.
    const code = crypto.randomUUID().slice(0, 4), k = new InlineKeyboard();
    if (!matches.length) {
      const guess = cut(whole ? args : args.split(/[\s,]+/)[0], 120);
      await this.setSession('offer', code, { name: guess });
      return this.say(`I don't know anyone called “${esc(guess)}”.`, k.text(`➕ Add ${cut(guess, 40)}`, `a:${code}`));
    }
    await this.setSession('pick', code, { cmd: name, rest });
    for (const p of matches.slice(0, 10)) k.text(cut(p.name + (p.role ? ` · ${p.role}` : '') + (p.archived ? ' (archived)' : ''), 60), `p:${code}:${p.id}`).row();
    return this.say(`Which one?${matches.length > 10 ? ' Showing the first 10. A longer name narrows it down.' : ''}`, k);
  }

  async run(cmd: string, p: Row, rest: string): Promise<void> {
    const name = `<b>${esc(p.name)}</b>`;
    if (cmd === 'who') return this.card(p);
    if (cmd === 'birthday') return rest ? this.saveField(p.id, 'birthday', rest, false) : this.birthdayCard(p);
    if (cmd === 'log') { const l = parseLog(rest); return this.log(p, l.kind, l.note); }
    if (cmd === 'edit') {
      const k = new InlineKeyboard();
      FIELDS.forEach(([, label], i) => { k.text(label, `f:${i}:${p.id}`); if (i % 2) k.row(); });
      return this.say(`What should I change for ${name}?`, k);
    }
    if (cmd === 'archive') {
      return p.archived
        ? this.say(`${name} is already archived.`, new InlineKeyboard().text('Bring back', `r:${p.id}`))
        : this.say(`Archive ${name}? Reminders stop, but nothing is deleted.`, new InlineKeyboard().text('Yes, archive', `x:${p.id}`).text('Cancel', 'c'));
    }
    if (cmd === 'tag') {
      const tags = parseTags(rest);
      if (!tags.length) return this.say(`Which tags? For example: ${EXAMPLE.tag}`);
      const saved = await this.update(p.id, { tags: [...new Set([...p.tags, ...tags])] });
      return this.say(`Tagged ✓ ${name}: ${esc(cut(saved.tags.join(', '), 600))}`);
    }
    if (cmd === 'snooze') {
      const m = rest.match(/^(?:(\d{1,4})\s*(?:d|days?)?)?$/i), days = Number(m?.[1] ?? 7);
      if (!m || days < 1 || days > 365) return this.say(`For how many days (1 to 365)? For example: ${EXAMPLE.snooze}`);
      const until = addDays(today(), days);
      await this.update(p.id, { snoozed_until: until });
      return this.say(`Snoozed ✓ ${name} until ${until}`);
    }
    // next
    if (!rest) return this.say(p.next_step ? `Next step for ${name}: ${esc(cut(p.next_step, 600))}${p.next_step_due ? ` (by ${p.next_step_due})` : ''}` : `No next step for ${name} yet. For example: ${EXAMPLE.next}`);
    if (/^(done|clear)$/i.test(rest)) { await this.update(p.id, { next_step: null, next_step_due: null }); return this.say(`Next step cleared ✓ ${name}`); }
    const by = rest.match(/^([\s\S]*\S)\s+by\s+(\d{4}-\d{1,2}-\d{1,2})$/i);
    if (by && !isDate(by[2])) return this.say(`${by[2]} isn't a date I can use. Please write it like 2027-01-10. Nothing was saved.`);
    await this.update(p.id, { next_step: by ? by[1] : rest, next_step_due: by ? by[2] : null });
    return this.say(`Next step saved ✓ ${name}: ${esc(cut(by ? by[1] : rest, 600))}${by ? ` (by ${by[2]})` : ''}`);
  }

  // ---- logging ----
  async log(p: Row, kind: string, note: string | null, done = false): Promise<void> {
    const row: Row = { owner_id: this.owner, person_id: p.id, kind, note, happened_on: today() };
    if (done) row.dedupe_key = `done:${p.id}:${today()}`;
    const { data, error } = await this.db.from('interactions').insert(row).select();
    if (done && error?.code === '23505') return this.say(`<b>${esc(p.name)}</b> is already logged for today.`);
    if (error) throw error;
    const id = data![0].id, k = new InlineKeyboard();
    const ask = !note && await this.quietly(this.setSession('note', null, { interaction: id, name: p.name }));
    if (ask) k.text('No note', 'c');
    k.text('Undo', `u:${id}`).row();
    if (p.next_step) k.text(cut(`✅ Also finished: ${p.next_step}`, 60), `n:${p.id}`);
    return this.say(`Logged ✓ <b>${esc(p.name)}</b>, ${kind}, today${note ? `\n${esc(cut(note, 600))}` : ''}${ask ? '\n\nWant to add a note? Type it now.' : ''}`, k);
  }

  // ---- answers inside a multi-step conversation ----
  async answer(s: Row, text: string): Promise<void> {
    const d = s.draft as Row;
    if (s.flow === 'note') {
      const rows = await ok(this.db.from('interactions').update({ note: text }).eq('owner_id', this.owner).eq('id', d.interaction).select());
      await this.quietly(this.clearSession());
      return this.say(rows.length ? `Note saved ✓ <b>${esc(d.name)}</b>` : 'That conversation was removed, so the note was not saved.');
    }
    if (s.flow === 'note_new') {
      const p = await this.person(d.person);
      if (!p) { await this.clearSession(); return this.say('That person no longer exists.'); }
      await this.log(p, 'message', text);
      await this.quietly(this.clearSession());
      return;
    }
    if (s.flow === 'edit') return this.saveField(d.person, d.field, text);
    if (s.step !== 'tier') return this.addStep(s.step, d, text);
    return TIERS.includes(text.toLowerCase()) ? this.create({ ...d, tier: text.toLowerCase() }) : this.ask('tier', d);
  }

  async saveField(id: string, field: string, text: string, inSession = true): Promise<void> {
    const label = FIELDS.find((f) => f[0] === field)![1], empty = text === '-';
    const retry = (why: string) => this.say(`${why} Please send it again, or /cancel.`);
    if (field === 'name' && (empty || text.length > 120)) return retry('A name needs 1 to 120 characters.');
    if (!empty && DATE_FIELDS.includes(field) && !isDate(text)) return retry("That isn't a date like 2027-01-10.");
    if (!empty && field === 'cadence_days' && !(/^\d{1,4}$/.test(text) && +text >= 1 && +text <= 3650)) return retry('I need a number of days from 1 to 3650.');
    if (field === 'birthday') {
      const b = /^(-|clear|none)$/i.test(text) ? null : parseBirthday(text);
      if (!b && text !== '-' && !/^(clear|none)$/i.test(text)) return this.say(`I couldn't read “${esc(cut(text, 60))}” as a birthday. Write it ${BIRTHDAY_HINT}.${inSession ? ' Please send it again, or /cancel.' : ''}`);
      const p = await this.update(id, { birthday_month: b?.birthday_month ?? null, birthday_day: b?.birthday_day ?? null, birth_year: b?.birth_year ?? null, birthday_wished_year: null });
      if (inSession) await this.quietly(this.clearSession());
      if (!b) return this.say(`Saved ✓ <b>${esc(p.name)}</b>, birthday cleared`);
      const st = await this.status(id);
      return this.say(`Saved ✓ <b>${esc(p.name)}</b>, birthday: ${formatBirthday(p)}${st ? ` · ${birthdaySoon(st)}` : ''}`, new InlineKeyboard().text(p.birthday_plan ? '🎁 Change the plan' : '🎁 Add a plan', `b:${id}`));
    }
    const value = field === 'tags' ? (empty ? [] : parseTags(text)) : empty ? null : field === 'cadence_days' ? +text : text;
    const p = await this.update(id, { [field]: value });
    await this.quietly(this.clearSession());
    return this.say(`Saved ✓ <b>${esc(p.name)}</b>, ${label.toLowerCase()}: ${empty ? 'cleared' : esc(cut(Array.isArray(value) ? value.join(', ') : text, 600))}`);
  }

  // ---- adding people ----
  async add(args: string): Promise<void> {
    if (!args) return this.ask('name', {});
    if (!args.includes('|')) return args.length > 120 ? this.say('That name is too long (120 characters at most).') : this.ask('met', { name: args });
    const parts = args.split('|').map((s) => s.trim()), last = parts[parts.length - 1].toLowerCase();
    let tier = 'regular';
    if (TIERS.includes(last)) { tier = last; parts.pop(); }
    if (!parts[0] || parts[0].length > 120 || parts.length > 3) {
      return this.say("I couldn't read that, so nothing was saved. The order is:\n/add name | how you met | one detail | tier\nThe tier is close, regular or light.");
    }
    return this.create({ name: parts[0], how_met: parts[1] || null, working_on: parts[2] || null, tier });
  }

  async ask(step: string, draft: Row): Promise<void> {
    await this.setSession('add', step, draft);
    const k = new InlineKeyboard(), name = `<b>${esc(draft.name)}</b>`;
    if (step === 'name') return this.say("What's their name?");
    if (step === 'met') return this.say(`Where or how did you meet ${name}?`, k.text('Skip', 's:met'));
    if (step === 'detail') return this.say(`A note about ${name}? For example, what they're working on or care about.`, k.text('Skip', 's:detail'));
    return this.say(`How close do you want to stay with ${name}?`, k.text('Close', 'w:close').text('Regular', 'w:regular').text('Light', 'w:light'));
  }

  addStep(step: string, d: Row, value: string | null): Promise<void> {
    if (step === 'name') return value && value.length <= 120 ? this.ask('met', { name: value }) : this.say('A name needs 1 to 120 characters. Please send it again.');
    if (step === 'met') return this.ask('detail', { ...d, how_met: value });
    return this.ask('tier', { ...d, working_on: value });
  }

  async create(d: Row): Promise<void> {
    const same = (await this.people()).filter((p) => p.name.toLowerCase() === d.name.toLowerCase()).length;
    await ok(this.db.from('people').insert({ owner_id: this.owner, name: d.name, how_met: d.how_met ?? null, working_on: d.working_on ?? null, tier: d.tier, met_on: today() }));
    await this.quietly(this.clearSession());
    return this.say(`Added ✓ <b>${esc(d.name)}</b>, ${d.tier}${same ? `\n\nYou now have ${same + 1} people with this name. A nickname helps tell them apart: /edit ${esc(d.name)}` : ''}`);
  }

  // ---- reading ----
  async card(p: Row): Promise<void> {
    const st = await this.status(p.id);
    const talks: Row[] = await ok(this.db.from('interactions').select('*').eq('owner_id', this.owner).eq('person_id', p.id).order('happened_on', { ascending: false }).order('created_at', { ascending: false }).limit(3));
    const line = (label: string, v: unknown) => v ? `${label}: ${esc(cut(String(v), 600))}` : '';
    const lines = [
      `<b>${esc(p.name)}</b>${p.nickname ? ` (${esc(p.nickname)})` : ''}${p.archived ? ' · archived' : ''}`,
      line('Role', p.role), line('Notes', p.working_on), line('How you met', p.how_met), line('Met on', p.met_on), line('Contact', p.contact_handle),
      `Tier: ${p.tier}${p.cadence_days ? `, every ${p.cadence_days} days` : ''}`,
      `Last contact: ${p.last_contact_on ? `${p.last_contact_on} (${ago(p.last_contact_on)})` : 'none yet'}`,
      line('Next step', p.next_step && p.next_step + (p.next_step_due ? ` (by ${p.next_step_due})` : '')),
      line('Snoozed until', p.snoozed_until > today() && p.snoozed_until), line('Tags', p.tags.join(', ')),
      line('Birthday', st?.birthday_month && `${formatBirthday(st)} · ${birthdaySoon(st)}`), line('Birthday plan', st?.birthday_month && p.birthday_plan),
    ].filter(Boolean);
    if (talks.length) lines.push('', '<b>Last conversations</b>', ...talks.map((t) => `${t.happened_on}, ${t.kind}${t.note ? `: ${esc(cut(t.note, 300))}` : ''}`));
    return this.say(lines.join('\n'));
  }

  async list(filter: string): Promise<void> {
    const f = filter.toLowerCase().replace(/^#/, '');
    const people = (await this.people()).filter((p) => f === 'archived' ? p.archived : !p.archived && (!f || p.tier === f || p.tags.some((t: string) => t.toLowerCase() === f)));
    if (!people.length) return this.say(f ? `Nobody matches “${esc(cut(f, 100))}”. You can filter by a tag, or by close, regular, light or archived.` : 'Your list is empty. Add someone with /add');
    const groups = TIERS.map((t) => ({ title: t[0].toUpperCase() + t.slice(1), g: people.filter((p) => p.tier === t) })).filter((x) => x.g.length);
    return this.say(groups.map(({ title, g }) => `<b>${title} (${g.length})</b>\n${g.map((p) => `• ${esc(p.name)}${p.role ? ` · ${esc(cut(p.role, 80))}` : ''}, ${lastContact(p)}`).join('\n')}`).join('\n\n'));
  }

  async birthdayCard(p: Row): Promise<void> {
    const st = await this.status(p.id), name = `<b>${esc(p.name)}</b>`, k = new InlineKeyboard();
    if (!st?.birthday_month) return this.say(`No birthday saved for ${name}. Send it ${BIRTHDAY_HINT}, for example: /birthday ${esc(p.name)} 14 Mar`);
    k.text(p.birthday_plan ? '🎁 Change the plan' : '🎁 Add a plan', `b:${p.id}`);
    if (!st.birthday_wished) k.text('✅ Wished', `g:${p.id}`);
    return this.say(`🎂 ${name}: ${formatBirthday(st)} · ${birthdaySoon(st)}${st.birthday_wished ? ', already wished ✓' : ''}\n🎁 ${p.birthday_plan ? esc(cut(p.birthday_plan, 600)) : 'No plan yet'}`, k);
  }

  async birthdays(): Promise<void> {
    const rows: Row[] = await ok(this.db.from('people_status').select('*').eq('owner_id', this.owner).eq('archived', false).lte('days_to_birthday', 30).order('days_to_birthday').order('name'));
    if (!rows.length) return this.say(`No birthdays in the next 30 days. Add one with ${EXAMPLE.birthday}`);
    return this.say(`<b>Birthdays in the next 30 days</b>\n${rows.map((p) => `🎂 <b>${esc(p.name)}</b>, ${birthdaySoon(p)}${p.birthday_wished ? ' ✓' : ''}\n    🎁 ${p.birthday_plan ? esc(cut(p.birthday_plan, 200)) : 'No plan yet'}`).join('\n')}`);
  }

  // "Wished": logs the birthday message as a conversation and stops this year's birthday reminders.
  async wished(p: Row): Promise<void> {
    const st = await this.status(p.id), name = `<b>${esc(p.name)}</b>`;
    if (!st?.next_birthday) return this.say(`No birthday saved for ${name}.`);
    const year = +String(st.next_birthday).slice(0, 4);
    await this.update(p.id, { birthday_wished_year: year });
    const { error } = await this.db.from('interactions').insert({ owner_id: this.owner, person_id: p.id, kind: 'message', note: '🎂 Birthday wishes', happened_on: today(), dedupe_key: `bday:${p.id}:${year}` });
    if (error && error.code !== '23505') throw error;
    return this.say(`🎂 Logged ✓ birthday wishes for ${name}. No more birthday reminders for them this year.`);
  }

  async tips(): Promise<void> {
    const tips: Row[] = await ok(this.db.from('tips').select('*').eq('owner_id', this.owner).order('sort_order'));
    if (!tips.length) return this.say('No tips yet. You can add some in the web app.');
    const groups = ['build', 'avoid', 'remember'].map((c) => ({ title: c[0].toUpperCase() + c.slice(1), g: tips.filter((t) => t.category === c) })).filter((x) => x.g.length);
    return this.say(groups.map(({ title, g }) => `<b>${title}</b>\n${g.map((t) => `• ${esc(cut(t.body, 600))}`).join('\n')}`).join('\n\n'));
  }

  // ---- button taps ----
  async tap(data: string, message: Row | undefined): Promise<void> {
    const [op, a = '', b = ''] = data.split(':');
    const expired = () => this.say('That button has expired. Please send the command again.');
    if (op === 'c') { await this.clearSession(); return this.say('OK.'); }
    if (op === 's' || op === 'w') {
      const s = await this.session();
      if (s?.flow !== 'add' || s.step !== (op === 's' ? a : 'tier')) return expired();
      return op === 's' ? this.addStep(a, s.draft, null) : this.create({ ...s.draft, tier: a });
    }
    if (op === 'a' || op === 'p') {
      const s = await this.session();
      if (s?.flow !== (op === 'a' ? 'offer' : 'pick') || s?.step !== a) return expired();
      if (op === 'a') return this.ask('met', { name: s.draft.name });
      const p = await this.person(b);
      await this.clearSession();
      return p ? this.run(s.draft.cmd, p, s.draft.rest) : expired();
    }
    if (op === 'u') {
      const rows = await ok(this.db.from('interactions').delete().eq('owner_id', this.owner).eq('id', a).select());
      await this.quietly(this.clearSession());
      return this.say(rows.length ? 'Undone ✓ That conversation was removed.' : 'That was already removed.');
    }

    const p = await this.person(op === 'f' || op === 't' ? b : a);
    if (!p) return this.say('That person no longer exists.');
    const name = `<b>${esc(p.name)}</b>`;
    if (op === 'd') { await this.log(p, 'message', null, true); return this.dropRow(message, p.id); }
    if (op === 'z') {
      const until = addDays(today(), 3);
      await this.update(p.id, { snoozed_until: until });
      await this.say(`Snoozed ✓ ${name} until ${until}`);
      return this.dropRow(message, p.id);
    }
    if (op === 'b') { await this.setSession('edit', null, { person: p.id, field: 'birthday_plan' }); return this.say(`What will you do for ${name}'s birthday?${p.birthday_plan ? `\nNow: ${esc(cut(p.birthday_plan, 600))}` : ''}\n\nFor example: dinner and a book on control systems. Send - to clear it.`); }
    if (op === 'g') { await this.wished(p); return this.dropRow(message, p.id); }
    if (op === 'o') { await this.setSession('note_new', null, { person: p.id }); return this.say(`What did you talk about with ${name}? I'll log it for today.`); }
    if (op === 'n') { await this.update(p.id, { next_step: null, next_step_due: null }); return this.say(`Next step cleared ✓ ${name}`); }
    if (op === 'x') { await this.update(p.id, { archived: true }); return this.say(`Archived ✓ ${name}. No more reminders.`, new InlineKeyboard().text('Bring back', `r:${p.id}`)); }
    if (op === 'r') { await this.update(p.id, { archived: false }); return this.say(`Back ✓ ${name} gets reminders again.`); }
    if (op === 't') { await this.update(p.id, { tier: a }); return this.say(`Saved ✓ ${name}, tier: ${esc(a)}`); }
    if (op === 'f' && FIELDS[+a]) {
      const [field, label] = FIELDS[+a];
      if (field === 'tier') return this.say(`New tier for ${name}?`, new InlineKeyboard().text('Close', `t:close:${p.id}`).text('Regular', `t:regular:${p.id}`).text('Light', `t:light:${p.id}`));
      await this.setSession('edit', null, { person: p.id, field });
      const now = field === 'birthday' ? formatBirthday(p) : Array.isArray(p[field]) ? p[field].join(', ') : p[field];
      return this.say(`${label} for ${name} is ${now ? `now: ${esc(cut(String(now), 600))}` : 'empty'}\n\nSend the new value${DATE_FIELDS.includes(field) ? ' as YYYY-MM-DD' : field === 'birthday' ? `, ${BIRTHDAY_HINT}` : ''}${field === 'name' ? '' : ', or - to clear it'}.`);
    }
    return expired();
  }

  // Takes a person's buttons off the reminder once they're dealt with.
  async dropRow(message: Row | undefined, id: string): Promise<void> {
    const rows = message?.reply_markup?.inline_keyboard as { callback_data?: string }[][] | undefined;
    const left = rows?.filter((r) => r.length && !r.some((b) => b.callback_data?.endsWith(id)));
    if (!rows || !left || left.length === rows.length) return;
    await this.quietly(this.api.editMessageReplyMarkup(this.chat, message!.message_id, { reply_markup: { inline_keyboard: left as never } }));
  }
}
