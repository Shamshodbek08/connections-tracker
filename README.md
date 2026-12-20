# Connections

Remember the people you meet and get a nudge to stay in touch. A Telegram bot and a website share one database.

- Website: https://connections-tracker-rho.vercel.app
- Database and bot: [Supabase project `connections`](https://supabase.com/dashboard/project/cwmboyaricthosbrssbm)
- Daily reminder: 21:00 Hong Kong time

## First-time setup

### 1. Bot token
1. In Telegram, open **@BotFather**.
2. Send `/newbot` for a new bot, or `/revoke` to get a fresh token for one you already have.
3. Open [Edge Function Secrets](https://supabase.com/dashboard/project/cwmboyaricthosbrssbm/functions/secrets).
4. Add a secret named `TELEGRAM_BOT_TOKEN` and paste the token as its value.

Never paste the token into a chat, a file or GitHub. Anyone who has it controls the bot.

### 2. Sign-in links
1. Open [URL Configuration](https://supabase.com/dashboard/project/cwmboyaricthosbrssbm/auth/url-configuration).
2. Set **Site URL** to `https://connections-tracker-rho.vercel.app` and save.

### 3. Your account
1. Open the website and enter the email you use for Supabase. The built-in email service only delivers to that address.
2. Open the link in the email. The first sign-in creates your account.

### 4. Close sign-ups
1. Open [Sign In / Providers](https://supabase.com/dashboard/project/cwmboyaricthosbrssbm/auth/providers).
2. Turn off **Allow new users to sign up** and save. You can still sign in.

### 5. Connect Telegram
1. On the website, open **Settings** and press **Connect Telegram**.
2. Press **Open Telegram and press Start**, then press **Start** in the chat.

The bot now answers only your chat and ignores everyone else.

## Using the bot

| Type | What happens |
|---|---|
| `/add` | Adds someone step by step |
| `/add Ali \| robotics intro \| building a drone gimbal \| close` | The same in one line: name, how you met, one detail, tier |
| `/log Ali coffee, talked about his UROP` | Logs a conversation. Types: coffee, message, call, class, event, other |
| `/who Ali` | Shows everything about Ali |
| `/next Ali send paper by 2027-01-10` | Sets a next step. `/next Ali done` clears it |
| `/due` | Who to reach out to now |
| `/list`, `/list robotics`, `/list close` | Everyone, or by tag or tier |
| `/snooze Ali 7` | No reminders for 7 days |
| `/edit Ali`, `/tag Ali robotics`, `/archive Ali` | Change details, add tags, stop reminders |
| `/tips`, `/help`, `/cancel` | Networking tips, all commands, stop the current question |

Part of a name is enough. If several people match, the bot asks which one.

Reminders come every 18 days for close, 40 for regular and 100 for light. Change this in **Settings**, or for one person with **Remind every (days)**.

## If something goes wrong

**No reminder at 21:00.** Run this in the [SQL Editor](https://supabase.com/dashboard/project/cwmboyaricthosbrssbm/sql/new):

```sql
select * from digest_log order by day desc limit 7;              -- was it delivered?
select * from cron.job_run_details order by start_time desc limit 10; -- did the schedule run?
```

To send one right now: `select call_function('daily-digest', '{"force": true}');`
To include the weekly summary: `select call_function('daily-digest', '{"force": true, "weekly": true}');`

Detailed errors are under **Edge Functions**, then the function's name, then **Logs**.

**Supabase paused the project.** Free projects can be paused after about a week of low activity. The daily reminder helps prevent it, but only a paid plan guarantees it.
1. Open the [project](https://supabase.com/dashboard/project/cwmboyaricthosbrssbm) and press **Restore**.
2. Wait a few minutes. Data, bot and schedule come back as they were.
3. Send `/due` to check.

**Backups.** The free plan has none. Use **Settings > Download backup** on the website now and then.

**The bot token changed.** Save the new one as in step 1, then press **Connect another chat** in Settings.

## For developers

```
supabase/migrations   tables, privacy rules, reminder logic, tips, schedule
supabase/functions    telegram-bot and daily-digest; shared code in _shared
web                   Vite + React + TypeScript; Vercel Root Directory is "web"
tests                 run against a real Postgres engine and a fake Telegram
```

- Tests: `npm install`, then `npm test`.
- Deploy the website: `npx vercel deploy --prod` inside `web`.
- Deploy the functions: `npx supabase functions deploy --project-ref cwmboyaricthosbrssbm`.
- In a brand-new project, run the migrations, then store the project address once: `select vault.create_secret('https://YOUR-PROJECT.supabase.co', 'project_url');`

Differences from the original instructions: the tips are added by the first migration when the account is created (no `seed.sql`). `CRON_SECRET` and `TELEGRAM_WEBHOOK_SECRET` are generated inside Supabase Vault. The owner's account and chat are linked by the **Connect Telegram** button. So `TELEGRAM_BOT_TOKEN` is the only secret to enter by hand.
