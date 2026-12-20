-- Connections Tracker: tables, reminder logic and privacy rules.

create function public.hkt_today() returns date language sql stable set search_path = '' as
$$ select (now() at time zone 'Asia/Hong_Kong')::date $$;

-- One row per account. The tier rhythm lives here and nowhere else.
create table public.settings (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  close_days int not null default 18 check (close_days between 1 and 3650),
  regular_days int not null default 40 check (regular_days between 1 and 3650),
  light_days int not null default 100 check (light_days between 1 and 3650),
  telegram_chat_id bigint unique,
  bot_username text,
  pairing_code text unique
);

create table public.people (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  nickname text, role text, how_met text, where_met text,
  met_on date default public.hkt_today(),
  working_on text, details text, contact_handle text,
  tier text not null default 'regular' check (tier in ('close', 'regular', 'light')),
  cadence_days int check (cadence_days between 1 and 3650),
  last_contact_on date,
  next_step text, next_step_due date, snoozed_until date,
  tags text[] not null default '{}',
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id)
);
create index people_owner on public.people (owner_id);

create table public.interactions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  person_id uuid not null,
  happened_on date not null default public.hkt_today(),
  kind text not null default 'other' check (kind in ('coffee', 'message', 'call', 'class', 'event', 'other')),
  note text,
  dedupe_key text, -- stops a double tap on "Done" from logging twice
  created_at timestamptz not null default now(),
  foreign key (person_id, owner_id) references public.people (id, owner_id) on delete cascade,
  unique (owner_id, dedupe_key)
);
create index interactions_person on public.interactions (person_id, happened_on desc);

create table public.tips (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  category text not null check (category in ('build', 'avoid', 'remember')),
  body text not null check (btrim(body) <> ''),
  sort_order int not null default 0
);
create index tips_owner on public.tips (owner_id);

-- Used only by the server functions.
create table public.bot_sessions (chat_id bigint primary key, flow text not null, step text, draft jsonb not null default '{}', updated_at timestamptz not null default now());
create table public.processed_updates (update_id bigint primary key, created_at timestamptz not null default now());
create table public.digest_log (owner_id uuid references auth.users(id) on delete cascade, day date, status text not null, detail text, updated_at timestamptz not null default now(), primary key (owner_id, day));

create function public.touch_updated_at() returns trigger language plpgsql set search_path = '' as
$$ begin new.updated_at := now(); return new; end $$;
create trigger people_touch before update on public.people for each row execute function public.touch_updated_at();

-- last_contact_on always equals the newest conversation, also after one is edited or deleted.
create function public.refresh_last_contact() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op <> 'INSERT' then
    update public.people p set last_contact_on = (select max(i.happened_on) from public.interactions i where i.person_id = p.id) where p.id = old.person_id;
  end if;
  if tg_op <> 'DELETE' then
    update public.people p set last_contact_on = (select max(i.happened_on) from public.interactions i where i.person_id = p.id),
      snoozed_until = case when tg_op = 'INSERT' then null else p.snoozed_until end
    where p.id = new.person_id;
  end if;
  return null;
end $$;
create trigger interactions_refresh after insert or update or delete on public.interactions for each row execute function public.refresh_last_contact();

-- security_invoker: the views obey the same owner-only rules as the tables.
create view public.people_status with (security_invoker = true) as
select x.*,
  public.hkt_today() - x.due_on as days_overdue,
  greatest(public.hkt_today() - x.due_on, public.hkt_today() - x.next_step_due) as urgency,
  case x.tier when 'close' then 1 when 'regular' then 2 else 3 end as tier_rank,
  not x.archived and coalesce(x.snoozed_until <= public.hkt_today(), true)
    and (public.hkt_today() >= x.due_on or coalesce(x.next_step_due <= public.hkt_today(), false)) as is_due
from (
  select p.*, coalesce(p.last_contact_on, p.met_on, (p.created_at at time zone 'Asia/Hong_Kong')::date)
    + coalesce(p.cadence_days, case p.tier when 'close' then s.close_days when 'regular' then s.regular_days else s.light_days end) as due_on
  from public.people p join public.settings s on s.owner_id = p.owner_id
) x;
create view public.people_due with (security_invoker = true) as
select * from public.people_status where is_due order by urgency desc, tier_rank, name;

-- A new account starts with its settings and the networking tips.
create function public.handle_new_user() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.settings (owner_id) values (new.id);
  insert into public.tips (owner_id, category, sort_order, body)
  select new.id, t.category, t.n, t.body from (values
    ('build', 1, 'Show up repeatedly in the same places: team, club, office hours, the same study spot.'),
    ('build', 2, 'Be curious about them, not impressive to them. Ask what they''re working on and what''s hard about it.'),
    ('build', 3, 'Remember details and bring them back later ("How did your thermo midterm go?").'),
    ('build', 4, 'Follow up within a day or two after a good conversation, with something specific.'),
    ('build', 5, 'Give before you ask: share a resource, help with something you''re good at, introduce two people.'),
    ('build', 6, 'Make small asks first; trust grows step by step.'),
    ('build', 7, 'Professors: go to office hours with a real question, read one of their papers first, ask about it.'),
    ('avoid', 1, 'Only reaching out when you need something.'),
    ('avoid', 2, 'Disappearing after a good first meeting.'),
    ('avoid', 3, 'Generic messages. Say why them, specifically.'),
    ('avoid', 4, 'Talking mostly about yourself.'),
    ('avoid', 5, 'Overcommitting, then flaking.'),
    ('avoid', 6, 'Coming on too strong too fast.'),
    ('avoid', 7, 'Ignoring peers to chase "important" people.'),
    ('avoid', 8, 'Gossip and burning bridges. Circles are small.'),
    ('remember', 1, 'Weak ties bring many new opportunities. Keep a wide, light network alongside a few deep friendships.'),
    ('remember', 2, 'You can''t be close to everyone, and that''s normal.'),
    ('remember', 3, 'Reliability is the cheapest, strongest networking tool.'),
    ('remember', 4, 'This system is for remembering and caring, not managing people like a pipeline.')
  ) t(category, n, body);
  return new;
end $$;
create trigger on_new_user after insert on auth.users for each row execute function public.handle_new_user();

-- Privacy: nothing for visitors, own rows only for the signed-in account.
alter table public.settings enable row level security;
alter table public.people enable row level security;
alter table public.interactions enable row level security;
alter table public.tips enable row level security;
alter table public.bot_sessions enable row level security;
alter table public.processed_updates enable row level security;
alter table public.digest_log enable row level security;

create policy own on public.settings for all to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy own on public.people for all to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy own on public.interactions for all to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy own on public.tips for all to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy own on public.digest_log for select to authenticated using (owner_id = (select auth.uid()));
create policy server_only on public.bot_sessions for all to authenticated using (false);
create policy server_only on public.processed_updates for all to authenticated using (false);

revoke all on all tables in schema public from anon, authenticated;
grant select, insert, update, delete on public.people, public.interactions, public.tips to authenticated;
grant select on public.settings, public.people_status, public.people_due, public.digest_log to authenticated;
grant update (close_days, regular_days, light_days) on public.settings to authenticated;
grant all on all tables in schema public to service_role;
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.hkt_today() to authenticated, service_role;
