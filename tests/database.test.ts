import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { startServer, USER, OTHER } from './server.ts';

const s = await startServer(); after(() => s.close());
const as = (key: string) => createClient(s.url, 'anon', { accessToken: async () => key });
const me = as('user:' + USER), other = as('user:' + OTHER), anon = createClient(s.url, 'anon');
const day = async (n: number) => (await s.pg.query<{ d: string }>(`select (public.hkt_today() + ${n})::text d`)).rows[0].d;
const add = async (p: object) => { const { data, error } = await me.from('people').insert(p).select().single(); assert.ifError(error); return data };
const status = async (id: string) => (await me.from('people_status').select('*').eq('id', id).single()).data;

test('a new account gets its settings and 19 tips', async () => {
  assert.equal((await me.from('tips').select('*')).data!.length, 19); assert.equal((await me.from('settings').select('*').single()).data.close_days, 18);
});
test('visitors see nothing and accounts cannot see or change each other, including through the views', async () => {
  const p = await add({ name: 'Private', met_on: await day(-200) });
  for (const t of ['people', 'interactions', 'tips', 'settings', 'people_due', 'people_status', 'bot_sessions', 'processed_updates', 'digest_log']) assert.ok((await anon.from(t).select('*')).error, 'anon ' + t);
  for (const t of ['people', 'people_due', 'people_status']) assert.equal((await other.from(t).select('*')).data!.length, 0, t);
  await other.from('people').update({ name: 'hacked' }).eq('id', p.id); await other.from('people').delete().eq('id', p.id); assert.equal((await status(p.id)).name, 'Private');
  assert.ok((await other.from('interactions').insert({ person_id: p.id })).error); assert.ok((await other.from('people').insert({ name: 'x', owner_id: USER })).error);
  assert.ok((await me.from('bot_sessions').select('*')).error); assert.ok((await me.rpc('server_secrets')).error); assert.ok((await me.rpc('pair_telegram', { p_code: 'x', p_chat: 1 })).error);
  assert.ok((await me.from('settings').update({ telegram_chat_id: 5 }).eq('owner_id', USER)).error, 'chat id is server only'); await me.from('people').delete().eq('id', p.id);
});
test('people become due on the right day for each tier', async () => {
  for (const [tier, n] of [['close', 18], ['regular', 40], ['light', 100]] as const) {
    assert.equal((await status((await add({ name: tier, tier, met_on: await day(-n) })).id)).is_due, true, tier + ' due'); assert.equal((await status((await add({ name: tier, tier, met_on: await day(-n + 1) })).id)).is_due, false, tier + ' not yet');
  }
  assert.equal((await status((await add({ name: 'own rhythm', cadence_days: 5, met_on: await day(-5) })).id)).is_due, true);
  assert.equal((await status((await add({ name: 'no date', met_on: null })).id)).is_due, false);
});
test('last contact follows added, edited and deleted conversations; snooze clears on contact', async () => {
  const p = await add({ name: 'Ali', met_on: await day(-300), snoozed_until: await day(5) }); assert.equal((await status(p.id)).is_due, false);
  const a = (await me.from('interactions').insert({ person_id: p.id, happened_on: await day(-50) }).select().single()).data, b = (await me.from('interactions').insert({ person_id: p.id }).select().single()).data;
  let x = await status(p.id); assert.equal(x.last_contact_on, await day(0)); assert.equal(x.snoozed_until, null); assert.equal(x.is_due, false);
  await me.from('interactions').delete().eq('id', b.id); x = await status(p.id); assert.equal(x.last_contact_on, await day(-50)); assert.equal(x.is_due, true);
  await me.from('interactions').update({ happened_on: await day(-3) }).eq('id', a.id); assert.equal((await status(p.id)).last_contact_on, await day(-3));
  await me.from('interactions').delete().eq('id', a.id); assert.equal((await status(p.id)).last_contact_on, null);
});
test('order: most overdue by either date, then tier; archived and snoozed are left out', async () => {
  await me.from('people').delete().neq('name', '');
  await add({ name: 'step', met_on: await day(0), next_step_due: await day(-30) }); await add({ name: 'late', tier: 'regular', met_on: await day(-50) }); await add({ name: 'tie light', tier: 'light', met_on: await day(-110) }); await add({ name: 'tie close', tier: 'close', met_on: await day(-28) });
  await add({ name: 'gone', archived: true, met_on: await day(-900) }); await add({ name: 'later', snoozed_until: await day(1), met_on: await day(-900) }); await add({ name: 'back today', snoozed_until: await day(0), met_on: await day(-41) });
  assert.deepEqual((await me.from('people_due').select('*').order('urgency', { ascending: false }).order('tier_rank').order('name')).data!.map(p => p.name), ['step', 'tie close', 'late', 'tie light', 'back today']);
});
test('the same Done tap cannot be saved twice', async () => {
  const p = await add({ name: 'Twice' }), row = { person_id: p.id, dedupe_key: 'done:' + p.id }; assert.ifError((await me.from('interactions').insert(row)).error); assert.equal((await me.from('interactions').insert(row)).error!.code, '23505');
});
test('the schedule is 21:00 and 21:10 Hong Kong time', async () => { assert.deepEqual((await s.pg.query<any>('select schedule from cron.jobs order by name')).rows.map(r => r.schedule), ['0 13 * * *', '10 13 * * *']) });
test('the tips page is saved as one step, only for the signed-in account', async () => {
  const theirs = (await other.from('tips').select('*')).data!.length;
  assert.ifError((await me.rpc('replace_tips', { p_tips: [{ category: 'build', body: 'One', sort_order: 1 }, { category: 'avoid', body: 'Two', sort_order: 1 }] })).error);
  assert.deepEqual((await me.from('tips').select('*').order('category')).data!.map((t) => t.body), ['Two', 'One']);
  assert.ok((await me.rpc('replace_tips', { p_tips: [{ category: 'build', body: 'ok', sort_order: 1 }, { category: 'nonsense', body: 'bad', sort_order: 2 }] })).error, 'a bad tip rejects the whole save');
  assert.equal((await me.from('tips').select('*')).data!.length, 2, 'nothing changed after the failed save');
  assert.equal((await other.from('tips').select('*')).data!.length, theirs); assert.ok((await anon.rpc('replace_tips', { p_tips: [] })).error);
});
test('birthdays: next date, age, reminder days by tier, "wished" stops them, bad dates refused', async () => {
  await me.from('people').delete().neq('name', '');
  const md = async (n: number) => { const d = await day(n); return { birthday_month: +d.slice(5, 7), birthday_day: +d.slice(8, 10) }; };
  const row = async (name: string, tier: string, n: number, extra = {}) => status((await add({ name, tier, ...(await md(n)), ...extra })).id);
  let x = await row('close in 7', 'close', 7, { birth_year: 2005 }); assert.equal(x.days_to_birthday, 7); assert.equal(x.birthday_alert, true); assert.equal(x.turns, +(await day(7)).slice(0, 4) - 2005);
  for (const [tier, n, alert] of [['close', 5, false], ['close', 0, true], ['regular', 7, false], ['regular', 3, true], ['light', 1, false], ['light', 0, true]] as const) assert.equal((await row(`${tier} ${n}`, tier, n)).birthday_alert, alert, `${tier} ${n}`);
  x = await row('passed', 'close', -1); assert.ok(x.days_to_birthday > 300, 'yesterday means next year');
  x = await row('wished', 'close', 3); await me.from('people').update({ birthday_wished_year: +x.next_birthday.slice(0, 4) }).eq('id', x.id); x = await status(x.id); assert.equal(x.birthday_wished, true); assert.equal(x.birthday_alert, false);
  x = await row('archived', 'close', 0, { archived: true }); assert.equal(x.birthday_alert, false);
  assert.equal((await status((await add({ name: 'none' })).id)).days_to_birthday, null);
  assert.deepEqual((await s.pg.query<any>(`select public.next_birthday(2, 29, '2027-03-01')::text a, public.next_birthday(2, 29, '2027-01-01')::text b, public.next_birthday(1, 1, '2026-12-31')::text c`)).rows[0], { a: '2028-02-29', b: '2027-02-28', c: '2027-01-01' });
  for (const bad of [{ birthday_month: 2, birthday_day: 30 }, { birthday_month: 4, birthday_day: 31 }, { birthday_month: 3 }, { birth_year: 2000 }, { birthday_month: 13, birthday_day: 1 }]) assert.ok((await me.from('people').insert({ name: 'bad', ...bad })).error, JSON.stringify(bad));
});
