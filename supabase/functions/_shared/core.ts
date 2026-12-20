// Shared by both functions: dates, database access, message text.
import { Api, InlineKeyboard } from 'grammy';
import type { SupabaseClient } from '@supabase/supabase-js';
import { birthdaySoon } from './birthday.ts';

// deno-lint-ignore no-explicit-any
export type Row = Record<string, any>;
// deno-lint-ignore no-explicit-any
export type Db = SupabaseClient<any, any, any>;

export const KINDS = ['coffee', 'message', 'call', 'class', 'event', 'other'];
export const TIERS = ['close', 'regular', 'light'];

// Hong Kong has no daylight saving, so it is always UTC+8.
export const today = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
export const isDate = (s: string) => /^\d{4}-\d\d-\d\d$/.test(s) && !isNaN(Date.parse(s)) && new Date(Date.parse(s)).toISOString().slice(0, 10) === s;
export const weekStart = (d: string) => addDays(d, -((new Date(d).getUTCDay() + 6) % 7));
export function ago(d: string) {
  const n = Math.round((Date.parse(today()) - Date.parse(d)) / 864e5);
  return n === 0 ? 'today' : n === 1 ? 'yesterday' : n > 1 ? `${n} days ago` : `on ${d}`;
}

export const cut = (s: string, n: number) => s.length > n ? s.slice(0, n - 1) + '…' : s;
export const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Every database answer goes through here, so no error can pass unnoticed.
// deno-lint-ignore no-explicit-any
export async function ok(q: PromiseLike<{ data: any; error: unknown }>): Promise<any> {
  const { data, error } = await q;
  if (error) throw error;
  return data;
}

// Telegram allows 4096 characters per message, so long answers are split at line ends.
export async function send(api: Api, chat: number, html: string, keyboard?: InlineKeyboard) {
  const parts: string[] = [];
  let part = '';
  for (const line of html.split('\n')) {
    if (part && part.length + line.length > 3900) { parts.push(part); part = ''; }
    part += (part ? '\n' : '') + line;
  }
  parts.push(part);
  const markup = keyboard && { inline_keyboard: keyboard.inline_keyboard.filter((r) => r.length) };
  for (const [i, text] of parts.entries()) {
    await api.sendMessage(chat, text, {
      parse_mode: 'HTML', link_preview_options: { is_disabled: true },
      reply_markup: i === parts.length - 1 ? markup : undefined,
    });
  }
}

export const lastContact = (p: Row) => p.last_contact_on ? `last contact ${ago(p.last_contact_on)}` : p.met_on ? `met ${ago(p.met_on)}, no contact since` : 'no contact yet';

export const duePeople = (db: Db, owner: string): Promise<Row[]> =>
  ok(db.from('people_due').select('*').eq('owner_id', owner).order('urgency', { ascending: false }).order('tier_rank').order('name'));

// Birthdays the reminder should mention today: 7, 3, 1 days before and on the day for close people, fewer for others.
export const birthdayAlerts = (db: Db, owner: string): Promise<Row[]> =>
  ok(db.from('people_status').select('*').eq('owner_id', owner).eq('birthday_alert', true).order('days_to_birthday').order('name'));

// The 21:00 message and /due: upcoming birthdays first, then who to reach out to.
export function reminderMessage(people: Row[], birthdays: Row[], max: number) {
  const due = dueMessage(people, max, birthdays.length > 0);
  if (!birthdays.length) return due;
  const keyboard = new InlineKeyboard();
  const lines = birthdays.map((p) => {
    keyboard.text(cut(`🎁 Plan · ${p.name}`, 30), `b:${p.id}`).text(cut(`✅ Wished · ${p.name}`, 30), `g:${p.id}`).row();
    return `🎂 <b>${esc(p.name)}</b> ${birthdaySoon(p)}\n    🎁 ${p.birthday_plan ? esc(cut(p.birthday_plan, 200)) : 'No plan yet'}`;
  });
  for (const row of due.keyboard?.inline_keyboard ?? []) if (row.length) keyboard.row(...row);
  return { html: `<b>Birthdays</b>\n${lines.join('\n')}${due.html ? '\n\n' + due.html : ''}`, keyboard };
}

export function dueMessage(people: Row[], max: number, quiet = false) {
  if (!people.length) return { html: quiet ? '' : 'All caught up today. ✨', keyboard: undefined };
  const shown = people.slice(0, max), keyboard = new InlineKeyboard();
  const blocks = shown.map((p, i) => {
    keyboard.text(`${i + 1} ✅ Done`, `d:${p.id}`).text(`${i + 1} ⏰ +3 days`, `z:${p.id}`).text(`${i + 1} 📝 Note`, `o:${p.id}`).row();
    const lines = [`${i + 1}. <b>${esc(p.name)}</b>${p.role ? ' · ' + esc(cut(p.role, 100)) : ''}`, lastContact(p)];
    if (p.next_step) lines.push(`➡️ ${esc(cut(p.next_step, 200))}${p.next_step_due ? ` (by ${p.next_step_due})` : ''}`);
    const starter = (p.working_on || p.details)?.split('\n')[0];
    if (starter) lines.push(`💬 Ask about: ${esc(cut(starter.replace(/\s+/g, ' '), 200))}`);
    return lines.join('\n');
  });
  const more = people.length - shown.length;
  return { html: `<b>Time to reach out</b>\n\n${blocks.join('\n\n')}${more ? `\n\nand ${more} more` : ''}`, keyboard };
}

export async function weeklyMessage(db: Db, owner: string) {
  const from = weekStart(today());
  const talks: Row[] = await ok(db.from('interactions').select('*').eq('owner_id', owner).gte('happened_on', from).lte('happened_on', today()));
  const people: Row[] = await ok(db.from('people').select('*').eq('owner_id', owner).order('name'));
  const due = await duePeople(db, owner);
  const ids = new Set(talks.map((t) => t.person_id));
  const names = (list: Row[]) => list.length ? `, ${esc(cut(list.map((p) => p.name).join(', '), 1000))}` : '';
  const talked = people.filter((p) => ids.has(p.id)), added = people.filter((p) => Date.parse(p.created_at) >= Date.parse(from + 'T00:00:00+08:00'));
  const overdue = due.slice(0, 3).map((p) => `• ${esc(p.name)}, ${lastContact(p)}`).join('\n');
  return `<b>Your week</b>\n\nTalked to: ${talked.length}${names(talked)}\nNew people: ${added.length}${names(added)}\n\n${overdue ? 'Most overdue\n' + overdue : 'Nobody is overdue.'}`;
}

// Called at 21:00, and again at 21:10 in case the first run failed. digest_log prevents a second message.
export async function runDigest(db: Db, api: Api, opts: { force?: boolean; weekly?: boolean } = {}) {
  const day = today(), sunday = new Date(day).getUTCDay() === 0;
  const accounts: Row[] = await ok(db.from('settings').select('*').not('telegram_chat_id', 'is', null));
  let failed = 0, sent = 0;
  for (const { owner_id, telegram_chat_id: chat } of accounts) {
    const note = (status: string, detail: string | null = null) =>
      ok(db.from('digest_log').upsert({ owner_id, day, status, detail, updated_at: new Date().toISOString() }, { onConflict: 'owner_id,day' }));
    let status = '';
    try {
      if (!opts.force) status = (await ok(db.from('digest_log').select('*').eq('owner_id', owner_id).eq('day', day)))[0]?.status ?? '';
      if (status === 'sent') continue;
      if (status !== 'weekly_failed') {
        const m = reminderMessage(await duePeople(db, owner_id), await birthdayAlerts(db, owner_id), 5);
        await send(api, chat, m.html, m.keyboard);
        status = 'weekly_failed'; // from here on only the weekly part can still fail
      }
      if (sunday || opts.weekly) await send(api, chat, await weeklyMessage(db, owner_id));
      await note('sent');
      sent++;
    } catch (e) {
      failed++;
      console.error('digest failed', e);
      await note(status || 'failed', cut(String((e as Error)?.message ?? e), 300)).catch((x) => console.error('digest log failed', x));
    }
  }
  await ok(db.from('processed_updates').delete().lt('created_at', new Date(Date.now() - 7 * 864e5).toISOString())).catch((e) => console.error('cleanup failed', e));
  return { accounts: accounts.length, sent, failed };
}
