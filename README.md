# Connections Tracker

**A personal CRM for staying in touch with the people you meet.** Log someone after a coffee or a class, and a Telegram bot reminds you at 21:00 when it's time to reach out again. Who is due depends on how close you want to stay with them. A web app shows the same data in more detail.

Built for one person (sign-ups are closed after the owner's account exists) and runs on free plans: Supabase for the database and bot, Vercel for the website. There is no server to keep running.

![Due page](docs/screenshots/due.png)

## Features

**Telegram bot**
- Add people in one line (`/add Ali | robotics intro | building a drone gimbal | close`) or step by step with buttons.
- Log conversations in plain language: `/log Ali coffee, talked about his UROP`.
- **A daily reminder at 21:00 (Hong Kong time)** lists up to five people who are due, most overdue first, each with **Done**, **+3 days** and **Note** buttons. On Sundays a weekly summary follows.
- **Birthdays:** warnings before the day, plus a plan for what you'll do ("dinner and a book"), and a **✅ Wished** button that logs the message and stops that year's reminders.
- Next steps with optional deadlines (`/next Ali send the paper by 2027-01-10`), snoozing, tags, archiving, and lookups (`/who`, `/list robotics`, `/due`).
- Names are matched forgivingly: part of a name or a nickname is enough, and if several people match, the bot asks which one.

**Web app**
- **Due:** upcoming birthdays (next 7 days) at the top, then today's list, with the same buttons as the bot.
- **People:** search, then filter by tier or tag and sort by name, last contact or most overdue.
- **Person page:** cards for profile, notes, next step, birthday, how you met and keeping in touch, each edited in one step, plus the conversation history.
- **This week:** who you talked to, new people, and who is most overdue.
- **Tips:** your own networking principles in three lists (build, avoid, remember), edited as one page.
- **Settings:** reminder rhythm per tier, Telegram pairing, and a JSON backup download.
- Works on phones (bottom navigation bar) and follows the system dark mode.

<p>
  <img src="docs/screenshots/person.png" alt="Person page" width="68%">
  <img src="docs/screenshots/phone.png" alt="Person page on a phone" width="24%">
</p>

## How reminders are decided

Each person has a tier: **close** (every 18 days), **regular** (40) or **light** (100). These defaults can be changed in Settings, or for one person.

A person becomes due when `last contact + tier days` has passed, or when their next step's deadline has passed. Snoozing hides them until a chosen date. Logging any conversation resets the clock. **Birthdays** (day and month, year optional) appear in the 21:00 reminder 7, 3 and 1 days before and on the day for close people; 3, 1 and 0 days for regular; and on the day only for light. This keeps the reminders that matter without flooding you about acquaintances. 29 February counts as 28 February in other years.

All of this is worked out by one database view (`people_status`), so the bot, the reminder and the website always agree.

## Architecture

```
 Telegram ──webhook──▶ Edge Function telegram-bot ──┐
                                                    ├──▶ Postgres (Supabase)
 pg_cron 21:00 ──────▶ Edge Function daily-digest ──┘      tables, views, RLS, Vault
                                                              ▲
 Browser ── static site on Vercel ── supabase-js ─────────────┘
```

| Part | Technology |
|---|---|
| Database | Supabase Postgres: row-level security on every table, `security_invoker` views, triggers |
| Bot and reminder | Supabase Edge Functions (Deno, TypeScript) with [grammY](https://grammy.dev) |
| Schedule | `pg_cron` + `pg_net`, with a retry 10 minutes later that never sends twice |
| Website | Vite, React 19, TypeScript, hosted on Vercel |
| Sign-in | Supabase Auth with email magic links |
| Tests | Node's test runner against [PGlite](https://pglite.dev) (real Postgres in WebAssembly) and a fake Telegram API |

The bot uses a webhook, so it only runs for the second it takes to handle a message. There is no always-on process.

## Security

- **Only the owner's chat gets answers.** Messages from any other Telegram user are dropped without a reply. The owner's chat is linked once through a one-time pairing link created on the website.
- **Only Telegram can call the bot.** Every webhook request must carry a secret that only Telegram and the database know. The scheduler uses a separate secret.
- **No anonymous access to data.** Visitors who aren't signed in can't read or write anything. Signed-in users only ever see their own rows (RLS by `owner_id`), and public sign-ups are switched off.
- **Secrets stay server-side.** The bot token is a Supabase function secret. The webhook and scheduler secrets are generated inside Supabase Vault. The website only holds the publishable key, which is safe to expose.

The full walk-through, from one Telegram message to the 21:00 reminder, is in **[docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md)**.

## Project structure

```
supabase/migrations/    schema, privacy rules, due logic, default tips, schedule
supabase/functions/     telegram-bot and daily-digest; shared code in _shared/
web/                    the website (Vite + React + TypeScript)
tests/                  database and bot tests, plus a local demo backend
docs/                   how it works, operations, screenshots
```

## Run your own copy

You need a free [Supabase](https://supabase.com) project, a [Vercel](https://vercel.com) account and a Telegram bot from [@BotFather](https://t.me/BotFather).

1. **Database:** run the files in `supabase/migrations/` in order in the Supabase SQL Editor, then store your project address once:
   ```sql
   select vault.create_secret('https://YOUR-PROJECT.supabase.co', 'project_url');
   ```
2. **Functions:** `npx supabase functions deploy --project-ref YOUR-PROJECT-REF`. Then add the function secret `TELEGRAM_BOT_TOKEN` in the dashboard. It is the only secret you enter by hand.
3. **Website:** import the repo into Vercel with **Root Directory** `web`, and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (see `web/.env.example`).
4. **Sign-in:** in Supabase **Auth > URL Configuration**, set **Site URL** to your Vercel address. Open the site and sign in with your email; the first sign-in creates your account.
5. **Lock it:** in **Auth > Sign In / Providers**, turn off **Allow new users to sign up**.
6. **Telegram:** on the website, go to **Settings > Connect Telegram** and press **Start** in the chat that opens.

If something stops working (no reminder, project paused, new bot token), see **[docs/OPERATIONS.md](docs/OPERATIONS.md)**.

## Development

```bash
npm install
npm test                 # 22 tests: privacy rules, due logic, birthdays, schedule, every bot command

cd web && npm install
npm run dev              # website against your Supabase project (needs web/.env.local)
```

`node tests/demo.ts` starts a local fake backend with sample people on port 54999, so the website can be tried without a Supabase project. Point `VITE_SUPABASE_URL` at `http://127.0.0.1:54999` to use it.

## Bot commands

| Command | What it does |
|---|---|
| `/add` | Add someone step by step, or in one line: `name \| how you met \| a note \| tier` |
| `/log Ali coffee, talked about his UROP` | Log a conversation (coffee, message, call, class, event, other) |
| `/who Ali` | Everything about a person, with the last three conversations |
| `/next Ali send paper by 2027-01-10` | Set a next step; `/next Ali done` clears it |
| `/due` | Who to reach out to now |
| `/list`, `/list robotics`, `/list close` | Everyone, or filtered by tag or tier |
| `/snooze Ali 7` | No reminders for 7 days |
| `/edit Ali`, `/tag Ali robotics`, `/archive Ali` | Change any detail, add tags, stop reminders |
| `/birthday Ali 14 Mar 2005` | Set a birthday (year optional); `/birthday Ali` shows it with plan buttons |
| `/birthdays` | Birthdays in the next 30 days, with plans |
| `/tips`, `/help`, `/cancel` | Networking tips, all commands, stop the current question |
