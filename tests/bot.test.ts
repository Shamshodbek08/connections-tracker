import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createClient } from '@supabase/supabase-js';
import { startServer, USER, OTHER } from './server.ts';
import { dailyDigest } from '../supabase/functions/_shared/digest.ts';
import { telegramBot } from '../supabase/functions/_shared/telegram.ts';
import { findPeople, parseLog } from '../supabase/functions/_shared/bot.ts';
import { parseBirthday } from '../supabase/functions/_shared/birthday.ts';
import fs from 'node:fs';

const s = await startServer();
const sent: { method: string; body: any }[] = [];
let telegramDown = false;
const tg = http.createServer((req, res) => {
  let raw = ''; req.on('data', (d) => raw += d).on('end', () => {
    const method = req.url!.split('/').pop()!, body = raw ? JSON.parse(raw) : {};
    res.setHeader('Content-Type', 'application/json');
    if (telegramDown) return void res.writeHead(500).end(JSON.stringify({ ok: false, error_code: 500, description: 'down' }));
    for (const r of body.reply_markup?.inline_keyboard ?? []) for (const b of r) assert.ok(Buffer.byteLength(b.callback_data) <= 64, 'callback_data too long');
    if (body.text) assert.ok(body.text.length <= 4096);
    sent.push({ method, body }); res.end(JSON.stringify({ ok: true, result: method === 'getMe' ? { id: 1, username: 'my_bot' } : true }));
  });
});
await new Promise<void>((r) => tg.listen(0, '127.0.0.1', r));
after(() => { tg.closeAllConnections(); tg.close(); return s.close(); });
console.error = () => {};

const env = (n: string) => ({ SUPABASE_URL: s.url, SUPABASE_SECRET_KEYS: '{"default":"service"}', TELEGRAM_BOT_TOKEN: '1:x', TELEGRAM_API_ROOT: `http://127.0.0.1:${(tg.address() as any).port}` } as Record<string, string>)[n];
const secret = async (n: string) => (await s.pg.query<any>(`select decrypted_secret v from vault.decrypted_secrets where name = '${n}'`)).rows[0].v;
const cron = await secret('cron_secret'), hook = await secret('webhook_secret');
const q = async (sql: string) => (await s.pg.query<any>(sql)).rows;
const me = createClient(s.url, 'anon', { accessToken: async () => 'user:' + USER });

let uid = 1;
const post = (body: object, headers: Record<string, string> = { 'x-telegram-bot-api-secret-token': hook }) => telegramBot(new Request('http://x', { method: 'POST', headers, body: JSON.stringify(body) }), env);
const digest = (body = {}, key = cron) => dailyDigest(new Request('http://x', { method: 'POST', headers: { 'x-cron-secret': key }, body: JSON.stringify(body) }), env);
const texts = () => sent.filter((x) => x.method === 'sendMessage').map((x) => x.body.text as string);
async function say(text: string, chat = 77) { sent.length = 0; const r = await post({ update_id: uid++, message: { message_id: 1, date: 0, chat: { id: chat, type: 'private' }, text } }); assert.equal(r.status, 200); return texts().join('\n---\n'); }
const buttons = () => sent.flatMap((x) => x.method === 'sendMessage' ? x.body.reply_markup?.inline_keyboard?.flat() ?? [] : []) as { text: string; callback_data: string }[];
async function tap(data: string, reply_markup?: object) { sent.length = 0; await post({ update_id: uid++, callback_query: { id: 'c', from: { id: 77 }, data, message: { message_id: 9, date: 0, chat: { id: 77, type: 'private' }, reply_markup } } }); assert.ok(sent.some((x) => x.method === 'answerCallbackQuery')); return texts().join('\n'); }
const press = (label: string) => { const b = buttons().find((x) => x.text.includes(label)); assert.ok(b, 'no button ' + label); return tap(b!.callback_data); };
const person = async (name: string) => (await q(`select *, next_step_due::text nsd, snoozed_until::text su, (snoozed_until - hkt_today()) sd from people where name = '${name}'`))[0];

beforeEach(async () => { telegramDown = false; s.state.fail = ''; await s.pg.exec('delete from people; delete from bot_sessions; delete from digest_log'); });

test('only Telegram and the schedule can call the functions', async () => {
  assert.equal((await post({}, {})).status, 401); assert.equal((await post({}, { 'x-telegram-bot-api-secret-token': 'wrong' })).status, 401); assert.equal((await digest({}, 'wrong')).status, 401);
});
test('strangers get no answer; the pairing link works once', async () => {
  assert.equal(await say('/start', 77), ''); assert.equal(await say('/start ' + 'a'.repeat(32)), '');
  const { data: code, error } = await me.rpc('telegram_link'); assert.ifError(error); assert.match(code, /^[0-9a-f]{32}$/);
  const call = (await q('select * from net.calls')).at(-1); assert.equal(call.url, 'http://fn.test/functions/v1/telegram-bot'); sent.length = 0;
  assert.equal((await post(call.body, call.headers)).status, 200); assert.equal(sent.find((x) => x.method === 'setWebhook')!.body.secret_token, hook); assert.equal((await q(`select bot_username from settings where owner_id='${USER}'`))[0].bot_username, 'my_bot');
  assert.match(await say('/start ' + code), /Connected ✓/); assert.equal(await say('/start ' + code, 88), ''); assert.equal(await say('/due', 88), ''); assert.match(await say('/help'), /\/log Ali coffee/);
});
test('/add in one line and step by step', async () => {
  assert.match(await say('/add Ali | robotics intro | building a drone gimbal | close'), /Added ✓ <b>Ali<\/b>, close/);
  let p = await person('Ali'); assert.deepEqual([p.how_met, p.working_on, p.tier, p.owner_id], ['robotics intro', 'building a drone gimbal', 'close', USER]);
  assert.match(await say('/add Bo | x | y | best'), /nothing was saved/); assert.equal(await person('Bo'), undefined);
  assert.match(await say('/add Cy | | light'), /Added ✓ <b>Cy<\/b>, light/); assert.equal((await person('Cy')).how_met, null);
  assert.match(await say('/add'), /their name/); assert.match(await say('Dana <b>&'), /meet <b>Dana &lt;b&gt;&amp;<\/b>/); assert.match(await press('Skip'), /A note about/); assert.match(await say('likes chess'), /How close/); const k = buttons()[0].callback_data; assert.match(await press('Close'), /Added ✓/);
  p = (await q(`select * from people where name like 'Dana%'`))[0]; assert.deepEqual([p.how_met, p.working_on, p.tier], [null, 'likes chess', 'close']); assert.match(await tap(k), /expired/);
  assert.match(await say('/add ali | x'), /2 people with this name/);
});
test('/log understands kinds, long names, several matches and unknown names', async () => {
  await say('/add Ali Khan | x'); await say('/add Alina | x');
  assert.match(await say('/log Ali Khan coffee, talked about his UROP'), /Logged ✓ <b>Ali Khan<\/b>, coffee, today\ntalked about his UROP/); assert.equal((await person('Ali Khan')).last_contact_on.toISOString().length > 0, true);
  assert.match(await say('/log ali call: exams'), /Which one/); assert.equal(buttons().length, 2); const old = buttons()[0].callback_data; assert.match(await press('Alina'), /Logged ✓ <b>Alina<\/b>, call, today\nexams/); assert.match(await tap(old), /expired/);
  assert.match(await say('/log Zoe coffee'), /don't know anyone called “Zoe”/); assert.match(await press('Add Zoe'), /Where or how did you meet <b>Zoe/);
  assert.match(await say('/log alina'), /add a note/); assert.match(await say('we talked about calls'), /Note saved ✓ <b>Alina/); assert.deepEqual((await q(`select kind, note from interactions where kind='other'`)), [{ kind: 'other', note: 'we talked about calls' }]); assert.match(await say('hello'), /didn't understand/);
  assert.match(await say('/log alina message hi'), /Logged/); assert.match(await press('Undo'), /Undone ✓/); assert.equal((await q('select * from interactions')).length, 3); assert.equal((await q('select * from interactions where owner_id is null')).length, 0);
});
test('parsing', () => {
  assert.deepEqual(parseLog("coffee's great"), { kind: 'other', note: "coffee's great" }); assert.deepEqual(parseLog('Coffee'), { kind: 'coffee', note: null }); assert.deepEqual(parseLog(', met him'), { kind: 'other', note: 'met him' });
  const people = [{ name: 'Ali' }, { name: 'Ali Khan', nickname: 'AK' }, { name: 'Salim' }]; const f = (t: string, w = false) => findPeople(people, t, w).matches.map((p) => p.name);
  assert.deepEqual(f('ali coffee'), ['Ali']); assert.deepEqual(f('ali khan, coffee'), ['Ali Khan']); assert.deepEqual(f('ak 7'), ['Ali Khan']); assert.deepEqual(f('lim x'), ['Salim']); assert.deepEqual(f('ali smith', true), []);
});
test('the same Telegram message is handled once', async () => {
  await say('/add Ali'); await say('/cancel'); await say('/add Ali | x'); const u = { update_id: 99999, message: { message_id: 1, date: 0, chat: { id: 77, type: 'private' }, text: '/log Ali coffee hi' } };
  await post(u); await post(u); assert.equal((await q('select * from interactions')).length, 1);
});
test('/next, /snooze, /tag, /edit, /archive, /who, /list, /tips', async () => {
  await say('/add Ali | robotics');
  assert.match(await say('/next Ali send paper by 2027-01-10'), /send paper \(by 2027-01-10\)/); assert.equal((await person('Ali')).nsd, '2027-01-10'); assert.match(await say('/next Ali x by 2027-02-31'), /Nothing was saved/); assert.equal((await person('Ali')).next_step, 'send paper');
  assert.match(await say('/snooze Ali 7'), /Snoozed ✓/); assert.equal((await person('Ali')).sd, 7); assert.match(await say('/snooze Ali soon'), /how many days/);
  await say('/tag Ali #Robotics startup'); await say('/tag ali startup'); assert.deepEqual((await person('Ali')).tags, ['robotics', 'startup']);
  assert.match(await say('/edit Ali'), /What should I change/); const labels = buttons(); assert.equal(labels.length, 14);
  assert.match(await tap(labels.find((b) => b.text === 'Role')!.callback_data), /is empty/); assert.match(await say('MAE year 3'), /Saved ✓ <b>Ali<\/b>, role: MAE year 3/);
  await tap(labels.find((b) => b.text === 'Met on')!.callback_data); assert.match(await say('yesterday'), /isn't a date/); assert.match(await say('2026-09-01'), /Saved ✓/);
  await tap(labels.find((b) => b.text.startsWith('Reminder'))!.callback_data); assert.match(await say('0'), /1 to 3650/); assert.match(await say('9'), /Saved ✓/); assert.equal((await person('Ali')).cadence_days, 9);
  await tap(labels.find((b) => b.text === 'Tier')!.callback_data); assert.match(await press('Light'), /tier: light/);
  await tap(labels.find((b) => b.text === 'Role')!.callback_data); assert.match(await say('-'), /cleared/); assert.equal((await person('Ali')).role, null); await say('/log ali coffee nice');
  const card = await say('/who ali'); for (const x of [/How you met: robotics/, /Met on: 2026-09-01/, /Tier: light, every 9 days/, /\(today\)/, /Next step: send paper/, /coffee: nice/]) assert.match(card, x);
  assert.match(await say('/list robotics'), /<b>Light \(1\)<\/b>\n• Ali/); assert.match(await say('/list close'), /Nobody matches/); assert.match(await say('/next ali done'), /cleared/);
  await say('/archive Ali'); assert.equal((await person('Ali')).archived, false); await press('Yes, archive'); assert.equal((await person('Ali')).archived, true); assert.match(await say('/list'), /list is empty/); await say('/archive Ali'); await press('Bring back'); assert.equal((await person('Ali')).archived, false);
  const tips = await say('/tips'); assert.match(tips, /<b>Build<\/b>[\s\S]*<b>Avoid<\/b>[\s\S]*<b>Remember<\/b>/); assert.equal(tips.match(/•/g)!.length, 19);
});
test('a failed save says so, and nothing is confirmed', async () => {
  await say('/add Ali | x'); s.state.fail = 'interactions'; assert.match(await say('/log Ali coffee'), /^⚠️ Couldn't save/); s.state.fail = 'people'; assert.match(await say('/snooze Ali 7'), /^⚠️ Couldn't save/); assert.match(await say('/add Bo | x'), /^⚠️ Couldn't save/);
  s.state.fail = 'bot_sessions'; assert.match(await say('/add'), /^⚠️/); s.state.fail = ''; assert.equal((await q('select * from interactions')).length, 0);
});
test('the bot never touches another account', async () => {
  await s.pg.exec(`insert into people (owner_id, name, met_on) values ('${OTHER}', 'Hidden', '2020-01-01')`); const id = (await person('Hidden')).id;
  assert.match(await say('/who Hidden'), /don't know anyone/); assert.match(await tap('d:' + id), /no longer exists/); assert.match(await tap('x:' + id), /no longer exists/); assert.match(await say('/due'), /All caught up/);
});
test('digest: five people, three working buttons, once a day, retry after a failure', async () => {
  assert.equal((await digest()).status, 200); sent.length = 0; await s.pg.exec('delete from digest_log'); await digest(); assert.deepEqual(texts().slice(0, 1), ['All caught up today. ✨']); await s.pg.exec('delete from digest_log');
  for (let i = 1; i <= 6; i++) await s.pg.exec(`insert into people (owner_id, name, role, met_on, working_on, next_step) values ('${USER}', 'P${i}', 'robotics', hkt_today() - ${100 + i}, 'drones', 'send paper')`);
  telegramDown = true; assert.equal((await digest()).status, 500); assert.equal((await q('select status from digest_log'))[0].status, 'failed'); telegramDown = false; sent.length = 0;
  assert.equal((await digest()).status, 200); const text = texts()[0]; assert.match(text, /1\. <b>P6<\/b> · robotics\nmet 106 days ago, no contact since\n➡️ send paper\n💬 Ask about: drones/); assert.match(text, /and 1 more/); assert.equal(buttons().length, 15);
  const markup = sent.find((x) => x.method === 'sendMessage')!.body.reply_markup, [done, snooze, , , , note] = buttons(); const before = sent.length; await digest(); assert.equal(sent.length, before, 'not sent twice');
  assert.match(await tap(done.callback_data, markup), /Logged ✓ <b>P6<\/b>, message, today[\s\S]*add a note/); assert.equal(sent.find((x) => x.method === 'editMessageReplyMarkup')!.body.reply_markup.inline_keyboard.length, 4); assert.match(await press('Also finished'), /Next step cleared ✓/); assert.match(await say('he passed'), /Note saved ✓ <b>P6/);
  assert.match(await tap(done.callback_data), /already logged/); assert.match(await tap(snooze.callback_data), /Snoozed ✓/); assert.equal((await person('P6')).sd, 3);
  assert.match(await tap(note.callback_data), /What did you talk about with <b>P5/); assert.match(await say('call soon'), /Logged ✓ <b>P5<\/b>, message, today\ncall soon/); assert.equal((await q('select * from interactions')).length, 2);
});
test('weekly summary, and long lists are split', async () => {
  await say('/add Ali | x'); await say('/log Ali coffee hi'); await s.pg.exec(`insert into people (owner_id, name, role, met_on) select '${USER}', 'Person ' || i, repeat('r', 70), hkt_today() - 300 from generate_series(1, 120) i`);
  sent.length = 0; assert.equal((await digest({ force: true, weekly: true })).status, 200); assert.match(texts().at(-1)!, /Talked to: 1, Ali\nNew people: 121, Ali/); assert.equal(texts().at(-1)!.match(/•/g)!.length, 3);
  await say('/list'); assert.ok(texts().length > 2); assert.equal(texts().join('\n').match(/•/g)!.length, 121);
});
test('birthday dates are read in the common ways; the website uses the same code', () => {
  const b = (t: string) => { const x = parseBirthday(t); return x && [x.birthday_day, x.birthday_month, x.birth_year]; };
  assert.deepEqual(b('14 Mar'), [14, 3, null]); assert.deepEqual(b('March 14, 2005'), [14, 3, 2005]); assert.deepEqual(b('14th march 2005'), [14, 3, 2005]); assert.deepEqual(b('14/3'), [14, 3, null]);
  assert.deepEqual(b('14.03.2005'), [14, 3, 2005]); assert.deepEqual(b('2005-03-14'), [14, 3, 2005]); assert.deepEqual(b('29 Feb'), [29, 2, null]);
  for (const bad of ['30 Feb', '29 Feb 2001', '31 Apr', '14 Ma', 'soon', '14', '1 Jan 1800', '']) assert.equal(parseBirthday(bad), null, bad);
  assert.equal(fs.readFileSync(new URL('../web/src/birthday.ts', import.meta.url), 'utf8'), fs.readFileSync(new URL('../supabase/functions/_shared/birthday.ts', import.meta.url), 'utf8'), 'web/src/birthday.ts must be a copy');
});
test('/birthday, /birthdays, /who, the plan, and the 21:00 birthday section with working buttons', async () => {
  await say('/add Ali Khan | x | y | close'); await say('/add Bo | x | y | light');
  const d = (await q(`select (hkt_today() + 3)::text d`))[0].d, mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+d.slice(5, 7) - 1], when = `${+d.slice(8)} ${mon}`;
  assert.match(await say('/birthday Ali Khan'), /No birthday saved/); assert.match(await say('/birthday Ali soon'), /couldn't read “soon”/);
  assert.match(await say(`/birthday Ali Khan ${when} 2005`), new RegExp(`Saved ✓ <b>Ali Khan</b>, birthday: ${when} 2005 · turns \\d+ in 3 days`)); assert.equal((await person('Ali Khan')).birth_year, 2005);
  assert.match(await press('Add a plan'), /What will you do for <b>Ali Khan<\/b>'s birthday/); assert.match(await say('dinner and a book'), /Saved ✓ <b>Ali Khan<\/b>, birthday plan: dinner and a book/);
  await say(`/birthday Bo ${when}`); assert.match(await say('/who ali'), new RegExp(`Birthday: ${when} 2005 · turns \\d+ in 3 days[\\s\\S]*Birthday plan: dinner and a book`));
  assert.match(await say('/birthdays'), /Ali Khan<\/b>, turns \d+ in 3 days[\s\S]*dinner and a book[\s\S]*Bo<\/b>, birthday in 3 days[\s\S]*No plan yet/);
  sent.length = 0; await digest({ force: true }); const text = texts()[0];
  assert.match(text, /^<b>Birthdays<\/b>\n🎂 <b>Ali Khan<\/b> turns \d+ in 3 days/); assert.doesNotMatch(text, /Bo<\/b>/, 'light people only on the day'); assert.doesNotMatch(text, /All caught up/, 'birthdays alone are not "all caught up"');
  const markup = sent.find((x) => x.method === 'sendMessage')!.body.reply_markup; assert.match(await press('Wished'), /Logged ✓ birthday wishes for <b>Ali Khan/);
  assert.deepEqual(await q(`select kind, note from interactions`), [{ kind: 'message', note: '🎂 Birthday wishes' }]); assert.equal((await person('Ali Khan')).last_contact_on !== null, true);
  const id = (await person('Ali Khan')).id; assert.match(await tap('g:' + id, markup), /Logged ✓/); assert.equal((await q('select * from interactions')).length, 1, 'wishes are logged once');
  sent.length = 0; await digest({ force: true }); assert.doesNotMatch(texts()[0], /Birthdays/, 'no more birthday reminders after Wished');
  await say('/edit Bo'); await tap(buttons().find((b) => b.text === 'Birthday')!.callback_data); assert.match(await say('31 Apr'), /couldn't read/); assert.match(await say('-'), /birthday cleared/); assert.equal((await person('Bo')).birthday_month, null);
});
