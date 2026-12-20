-- The app now shows one "Notes" field (working_on) and one "How you met" field (how_met).
-- Copies the old second fields into them. The old columns (details, where_met) are kept, unused, so nothing is lost.
update public.people set working_on = concat_ws(E'\n', nullif(working_on, ''), nullif(details, '')) where nullif(details, '') is not null;
update public.people set how_met = concat_ws(', ', nullif(how_met, ''), nullif(where_met, '')) where nullif(where_met, '') is not null;
