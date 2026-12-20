# Operations: when something goes wrong

**No reminder at 21:00.** Run this in the **SQL Editor** (Supabase dashboard):

```sql
select * from digest_log order by day desc limit 7;              -- was it delivered?
select * from cron.job_run_details order by start_time desc limit 10; -- did the schedule run?
```

To send one right now: `select call_function('daily-digest', '{"force": true}');`
To include the weekly summary: `select call_function('daily-digest', '{"force": true, "weekly": true}');`

Detailed errors are under **Edge Functions**, then the function's name, then **Logs**.

**Supabase paused the project.** Free projects can be paused after about a week of low activity. The daily reminder helps prevent it, but only a paid plan guarantees it.
1. Open the **project** (Supabase dashboard) and press **Restore**.
2. Wait a few minutes. Data, bot and schedule come back as they were.
3. Send `/due` to check.

**Backups.** The free plan has none. Use **Settings > Download backup** on the website now and then.

**The bot token changed.** Save the new one as in step 1, then press **Connect another chat** in Settings.

## Deploying changes

- Website: `npx vercel deploy --prod` inside `web/`.
- Functions: `npx supabase functions deploy --project-ref <your-project-ref>`.
- Database changes: add a new numbered file to `supabase/migrations/` and run it in the SQL Editor (or `npx supabase db push`).
