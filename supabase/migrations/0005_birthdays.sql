-- Birthdays: day and month (year optional), a plan for what to do, and reminders before the day.
-- Only adds columns; nothing existing changes.

alter table public.people
  add column birthday_month smallint check (birthday_month between 1 and 12),
  add column birthday_day smallint check (birthday_day between 1 and 31),
  add column birth_year smallint check (birth_year between 1900 and 2100),
  add column birthday_plan text check (char_length(birthday_plan) <= 2000),
  add column birthday_wished_year smallint, -- the year whose birthday was already handled ("Wished")
  add constraint birthday_complete check ((birthday_month is null) = (birthday_day is null)),
  add constraint birthday_real_day check (birthday_month is null or birthday_day <= case when birthday_month = 2 then 29 when birthday_month in (4, 6, 9, 11) then 30 else 31 end),
  add constraint birth_year_needs_day check (birth_year is null or birthday_month is not null);

-- The next birthday on or after a day. 29 February falls on 28 February in other years.
create function public.next_birthday(m int, d int, from_day date) returns date language sql immutable set search_path = '' as $$
  with y as (select extract(year from from_day)::int as y),
  c as (select least(make_date(y, m, 1) + (d - 1), (make_date(y, m, 1) + interval '1 month - 1 day')::date) as this_year,
               least(make_date(y + 1, m, 1) + (d - 1), (make_date(y + 1, m, 1) + interval '1 month - 1 day')::date) as next_year from y)
  select case when m is null or d is null then null when this_year >= from_day then this_year else next_year end from c
$$;

-- Days before a birthday when the 21:00 reminder mentions it, by tier.
create function public.birthday_alert_days(tier text) returns int[] language sql immutable set search_path = '' as $$
  select case tier when 'close' then array[7, 3, 1, 0] when 'regular' then array[3, 1, 0] else array[0] end
$$;

drop view public.people_due;
drop view public.people_status;

create view public.people_status with (security_invoker = true) as
select x.*,
  public.hkt_today() - x.due_on as days_overdue,
  greatest(public.hkt_today() - x.due_on, public.hkt_today() - x.next_step_due) as urgency,
  case x.tier when 'close' then 1 when 'regular' then 2 else 3 end as tier_rank,
  not x.archived and coalesce(x.snoozed_until <= public.hkt_today(), true)
    and (public.hkt_today() >= x.due_on or coalesce(x.next_step_due <= public.hkt_today(), false)) as is_due,
  x.next_birthday - public.hkt_today() as days_to_birthday,
  extract(year from x.next_birthday)::int - x.birth_year as turns,
  coalesce(x.birthday_wished_year = extract(year from x.next_birthday), false) as birthday_wished,
  not x.archived and not coalesce(x.birthday_wished_year = extract(year from x.next_birthday), false)
    and coalesce((x.next_birthday - public.hkt_today()) = any (public.birthday_alert_days(x.tier)), false) as birthday_alert
from (
  select p.*, coalesce(p.last_contact_on, p.met_on, (p.created_at at time zone 'Asia/Hong_Kong')::date)
    + coalesce(p.cadence_days, case p.tier when 'close' then s.close_days when 'regular' then s.regular_days else s.light_days end) as due_on,
    public.next_birthday(p.birthday_month, p.birthday_day, public.hkt_today()) as next_birthday
  from public.people p join public.settings s on s.owner_id = p.owner_id
) x;

create view public.people_due with (security_invoker = true) as
select * from public.people_status where is_due order by urgency desc, tier_rank, name;

revoke all on public.people_status, public.people_due from anon, authenticated;
grant select on public.people_status, public.people_due to authenticated;
grant all on public.people_status, public.people_due to service_role;
revoke execute on function public.next_birthday(int, int, date), public.birthday_alert_days(text) from public, anon;
grant execute on function public.next_birthday(int, int, date), public.birthday_alert_days(text) to authenticated, service_role;
