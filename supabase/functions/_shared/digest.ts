// Entry point of the daily-digest function.
import { runDigest } from './core.ts';
import { connect, type Env, json, secrets, telegram } from './http.ts';

export async function dailyDigest(req: Request, env: Env): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'POST only' });
  try {
    const db = connect(env), s = await secrets(db);
    if (req.headers.get('x-cron-secret') !== s.cron_secret) return json(401, { error: 'not allowed' });
    const result = await runDigest(db, telegram(env), await req.json().catch(() => ({})));
    return json(result.failed ? 500 : 200, result);
  } catch (e) {
    console.error('daily-digest failed', e);
    return json(500, { error: 'failed' });
  }
}
