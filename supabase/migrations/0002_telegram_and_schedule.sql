-- Pairing with Telegram, and the daily schedule. Secrets are created inside the database, so nobody has to copy them.
create extension if not exists pg_cron;
create extension if not exists pg_net;

select vault.create_secret(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'cron_secret');
select vault.create_secret(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'webhook_secret');

create function public.server_secrets() returns jsonb language sql stable security definer set search_path = '' as
$$ select jsonb_object_agg(name, decrypted_secret) from vault.decrypted_secrets where name in ('cron_secret', 'webhook_secret', 'project_url') $$;

create function public.call_function(p_name text, p_body jsonb) returns bigint language sql security definer set search_path = '' as $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/' || p_name,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body := p_body, timeout_milliseconds := 30000)
$$;

-- The web app calls this: it registers the bot's webhook and returns a one-time code for t.me/<bot>?start=<code>.
create function public.telegram_link() returns text language plpgsql security definer set search_path = '' as $$
declare code text := replace(gen_random_uuid()::text, '-', '');
begin
  update public.settings set pairing_code = code where owner_id = auth.uid();
  if not found then raise exception 'not signed in'; end if;
  perform public.call_function('telegram-bot', '{"setup": true}');
  return code;
end $$;

create function public.pair_telegram(p_code text, p_chat bigint) returns uuid language plpgsql security definer set search_path = '' as $$
declare o uuid;
begin
  select owner_id into o from public.settings where pairing_code = p_code;
  if o is null then return null; end if;
  update public.settings set telegram_chat_id = null where telegram_chat_id = p_chat and owner_id <> o;
  update public.settings set telegram_chat_id = p_chat, pairing_code = null where owner_id = o;
  return o;
end $$;

revoke execute on function public.server_secrets(), public.call_function(text, jsonb), public.telegram_link(), public.pair_telegram(text, bigint) from public, anon, authenticated;
grant execute on function public.server_secrets(), public.pair_telegram(text, bigint) to service_role;
grant execute on function public.telegram_link() to authenticated;

-- pg_cron runs in UTC: 13:00 UTC is 21:00 in Hong Kong. The 21:10 run does nothing if the first one was delivered.
select cron.schedule('daily-digest', '0 13 * * *', $$select public.call_function('daily-digest', '{}')$$);
select cron.schedule('daily-digest-retry', '10 13 * * *', $$select public.call_function('daily-digest', '{}')$$);
