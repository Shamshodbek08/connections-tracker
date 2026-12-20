import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string, key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;
if (!url || !key) throw new Error('Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY (see .env.example).');

// "implicit" lets a sign-in link work even when the email opens in another browser.
export const supabase = createClient(url, key, { auth: { flowType: 'implicit' } });

export type Tier = 'close' | 'regular' | 'light';
export interface Person {
  id: string; name: string; nickname: string | null; role: string | null; how_met: string | null; where_met: string | null; met_on: string | null;
  working_on: string | null; details: string | null; contact_handle: string | null; tier: Tier; cadence_days: number | null; last_contact_on: string | null;
  next_step: string | null; next_step_due: string | null; snoozed_until: string | null; tags: string[]; archived: boolean; created_at: string;
  due_on: string; days_overdue: number; urgency: number; tier_rank: number; is_due: boolean;
  birthday_month: number | null; birthday_day: number | null; birth_year: number | null; birthday_plan: string | null; birthday_wished_year: number | null;
  next_birthday: string | null; days_to_birthday: number | null; turns: number | null; birthday_wished: boolean; birthday_alert: boolean;
}
export interface Talk { id: string; person_id: string; happened_on: string; kind: string; note: string | null; created_at: string }
export interface Tip { id: string; category: 'build' | 'avoid' | 'remember'; body: string; sort_order: number }
export interface Settings { owner_id: string; close_days: number; regular_days: number; light_days: number; telegram_chat_id: number | null; bot_username: string | null }
export interface Data { people: Person[]; talks: Talk[]; tips: Tip[]; settings: Settings }

export const KINDS = ['coffee', 'message', 'call', 'class', 'event', 'other'];
export const TIERS: Tier[] = ['close', 'regular', 'light'];

// Hong Kong has no daylight saving, so it is always UTC+8.
export const today = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
export const weekStart = (d: string) => addDays(d, -((new Date(d).getUTCDay() + 6) % 7));
export function ago(d: string) {
  const n = Math.round((Date.parse(today()) - Date.parse(d)) / 864e5);
  return n === 0 ? 'today' : n === 1 ? 'yesterday' : n > 1 ? `${n} days ago` : `on ${d}`;
}
export const lastContact = (p: Person) => p.last_contact_on ? `last contact ${ago(p.last_contact_on)}` : p.met_on ? `met ${ago(p.met_on)}, no contact since` : 'no contact yet';
export const parseTags = (s: string) => [...new Set(s.toLowerCase().split(/[\s,]+/).map((t) => t.replace(/^#+/, '')).filter(Boolean))];

// Throws on any error, so a failed save can never look like a success.
export async function ok<T>(q: PromiseLike<{ data: T; error: unknown }>): Promise<NonNullable<T>> {
  const { data, error } = await q;
  if (error) throw error;
  return data as NonNullable<T>;
}

// Supabase returns at most 1000 rows per request, so read page by page.
async function all<T>(table: string): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const page = await ok(supabase.from(table).select('*').order('id').range(rows.length, rows.length + 999)) as T[];
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

export async function load(): Promise<Data> {
  const [people, talks, tips, settings] = await Promise.all([
    all<Person>('people_status'), all<Talk>('interactions'), all<Tip>('tips'), ok(supabase.from('settings').select('*').single()),
  ]);
  talks.sort((a, b) => b.happened_on.localeCompare(a.happened_on) || b.created_at.localeCompare(a.created_at));
  people.sort((a, b) => a.name.localeCompare(b.name));
  tips.sort((a, b) => a.sort_order - b.sort_order);
  return { people, talks, tips, settings: settings as Settings };
}

// .single() also fails when no row was changed.
export const updatePerson = (id: string, values: Partial<Person>) => ok(supabase.from('people').update(values).eq('id', id).select('id').single());
export const addTalk = (values: Partial<Talk> & { dedupe_key?: string }) => ok(supabase.from('interactions').insert(values).select('id').single());

// Same order as the Telegram digest.
export const duePeople = (people: Person[]) => people.filter((p) => p.is_due).sort((a, b) => b.urgency - a.urgency || a.tier_rank - b.tier_rank || a.name.localeCompare(b.name));

// Birthdays in the next 7 days that haven't been wished yet, soonest first.
export const soonBirthdays = (people: Person[]) => people.filter((p) => !p.archived && !p.birthday_wished && p.days_to_birthday != null && p.days_to_birthday <= 7)
  .sort((a, b) => a.days_to_birthday! - b.days_to_birthday! || a.name.localeCompare(b.name));

// "Wished": stops this year's birthday reminders and logs the message as a conversation (once, also if the bot logged it first).
export async function wishBirthday(p: Person) {
  const year = +p.next_birthday!.slice(0, 4);
  await updatePerson(p.id, { birthday_wished_year: year });
  try { await addTalk({ person_id: p.id, kind: 'message', note: '🎂 Birthday wishes', happened_on: today(), dedupe_key: `bday:${p.id}:${year}` }); }
  catch (e) { if ((e as { code?: string }).code !== '23505') throw e; }
}
