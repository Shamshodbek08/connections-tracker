// Entry point of the telegram-bot function.
import type { Api } from 'grammy';
import { handleUpdate } from './bot.ts';
import { type Db, ok, type Row } from './core.ts';
import { connect, type Env, json, secrets, telegram } from './http.ts';

export async function telegramBot(req: Request, env: Env): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'POST only' });
  try {
    const db = connect(env), s = await secrets(db);
    if (req.headers.get('x-cron-secret') === s.cron_secret) return await setup(db, telegram(env), s);
    if (req.headers.get('x-telegram-bot-api-secret-token') !== s.webhook_secret) return json(401, { error: 'not allowed' });
    await handleUpdate(await req.json(), db, telegram(env));
    return json(200, { ok: true });
  } catch (e) {
    console.error('telegram-bot failed', e);
    return json(500, { error: 'failed' }); // Telegram will try again
  }
}

// Points the bot at this function. Started by the web app's "Connect Telegram" button.
async function setup(db: Db, api: Api, s: Row) {
  const me = await api.getMe();
  await api.setWebhook(`${s.project_url}/functions/v1/telegram-bot`, { secret_token: s.webhook_secret, allowed_updates: ['message', 'callback_query'], max_connections: 1 });
  const commands = { add: 'Add someone', log: 'Log a conversation', who: 'Everything about someone', next: 'Set the next step', due: 'Who to reach out to', list: 'Everyone, by tier', snooze: 'Pause reminders', edit: 'Change details', tag: 'Add tags', archive: 'Stop reminders', birthday: 'Set a birthday', birthdays: 'Birthdays in the next 30 days', tips: 'Networking tips', help: 'All commands' };
  await api.setMyCommands(Object.entries(commands).map(([command, description]) => ({ command, description })));
  await ok(db.from('settings').update({ bot_username: me.username }).not('owner_id', 'is', null));
  return json(200, { bot: me.username });
}
