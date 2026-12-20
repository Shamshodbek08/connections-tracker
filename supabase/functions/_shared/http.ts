// Request checks for both functions. Nothing runs before the caller has proved who it is.
import { Api } from 'grammy';
import { createClient } from '@supabase/supabase-js';
import { type Db, ok, type Row } from './core.ts';

export type Env = (name: string) => string | undefined;
let cached: Row | undefined;

export function connect(env: Env): Db {
  const key = JSON.parse(env('SUPABASE_SECRET_KEYS')!).default;
  return createClient(env('SUPABASE_URL')!, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
export function telegram(env: Env) {
  const token = env('TELEGRAM_BOT_TOKEN')?.trim();
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN is not set');
  return new Api(token, { apiRoot: env('TELEGRAM_API_ROOT') || 'https://api.telegram.org' });
}
export async function secrets(db: Db): Promise<Row> {
  const s: Row = cached ?? await ok(db.rpc('server_secrets'));
  if (!s?.cron_secret || !s.webhook_secret || !s.project_url) throw new Error('cron_secret, webhook_secret or project_url is missing in Vault');
  return cached = s;
}
export const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
