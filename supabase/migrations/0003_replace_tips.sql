-- Saves the whole tips page in one step: either every change is saved or none is.
-- security invoker: it runs with the signed-in account's own rights, so the privacy rules still apply.
create function public.replace_tips(p_tips jsonb) returns void language plpgsql security invoker set search_path = '' as $$
begin
  if jsonb_typeof(p_tips) <> 'array' then raise exception 'tips must be a list'; end if;
  delete from public.tips where owner_id = auth.uid();
  insert into public.tips (owner_id, category, body, sort_order)
  select auth.uid(), t.category, t.body, t.sort_order from jsonb_to_recordset(p_tips) as t(category text, body text, sort_order int);
end $$;
revoke execute on function public.replace_tips(jsonb) from public, anon;
grant execute on function public.replace_tips(jsonb) to authenticated;
