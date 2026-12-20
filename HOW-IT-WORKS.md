# How the Connections Tracker works

Every part of this system is a computer receiving a message and deciding whether to believe it. The sections below follow that one idea from start to finish.

## 1. The parts

| Part | Where it lives | What it does |
|---|---|---|
| Database | Supabase (Singapore) | Stores people, conversations, tips and settings. Works out who is due. |
| `telegram-bot` program | Supabase Edge Function | Runs once for each Telegram message or button tap, then stops. |
| `daily-digest` program | Supabase Edge Function | Runs once at 21:00 and sends the reminder. |
| Alarm clock | Inside the database (pg_cron) | Starts `daily-digest` every day at 13:00 UTC, which is 21:00 Hong Kong time. |
| Vault | Inside the database | Locked storage for two passwords the database generated itself. |
| Auth | Supabase | Your account and the emailed sign-in links. |
| Website | Vercel | Files only: design and code, no data. Your browser fetches data straight from Supabase. |
| Source code | Your laptop | Code, tests and Git history. Not needed day to day. |

## 2. Why the bot needs no always-on server

A bot can get its messages in one of two ways:

- **Polling:** the program asks Telegram "anything new?" every second, so it must run 24/7 (Railway and similar hosts).
- **Webhook (used here):** we gave Telegram a web address once, and Telegram delivers each message there the moment it arrives.

With a webhook, the program only needs to exist when a message comes in. Supabase Edge Functions do exactly that: wake up, handle the message in about a second, stop. When nobody messages the bot, nothing runs.

## 3. The bot: what happens to one message

You send `/log Ali coffee`. Telegram forwards it to `.../functions/v1/telegram-bot`. The delivery contains:

- **A password**, attached by Telegram (see 3a).
- **The chat id**, a number Telegram gives every chat. Telegram writes it itself, so the sender can't change it.
- **Your text.**

The program then asks two questions, in this order.

### 3a. "Did this really come through Telegram?" (the password)

The bot's address is public. Anyone could send it a hand-made message claiming `chat id: <yours>`, without going through Telegram. If the program believed it, that person could change your data blindly. They couldn't read anything, because replies go through Telegram to your real chat.

So the program first checks for the password:

1. The database generated a random password and stored it in Vault.
2. When you pressed **Connect Telegram**, the bot program read it and told Telegram: "deliver this bot's messages to this address, and attach this password to each one." Telegram accepted that call because it was signed with the **bot token**, which only the bot's owner has.
3. Telegram now attaches the password to every delivery, whoever wrote the message.

A message without the password didn't come from Telegram, so it's discarded. The password proves who **delivered** the message, not who **wrote** it. Its job is to make the chat id trustworthy.

### 3b. "Is this chat the owner?" (the chat id)

The `settings` table has one row per account:

| owner (account) | telegram_chat_id |
|---|---|
| your account | your chat id |

The program looks for a row with this message's chat id:

- **Found:** the row says which account the chat belongs to. The program works only with that account's data and replies.
- **Not found** (any stranger): the program stops. The bot can only speak by explicitly asking Telegram to send a message, so if it never asks, the stranger gets silence and nothing is saved.

The program also remembers each message's number and ignores repeats, because Telegram resends a message if a reply fails. That way one `/log` is never saved twice.

### 3c. How your chat id got into that row (the pairing code)

The bot sees chat ids, and the website sees accounts. Nothing linked the two until **Connect Telegram**:

1. On the website, signed in, you pressed the button. The database put a random 32-character code in your account's row.
2. The link `t.me/<bot>?start=<code>` made your Telegram send `/start <code>` to the bot.
3. Telegram delivered it with the password and your chat id.
4. The bot found the row holding that code, wrote your chat id into it, and deleted the code.

The code was created where only you could be (signed in on the website) and delivered from where only you could be (your Telegram). Nobody else can repeat this:

- Codes are only made for a signed-in account.
- Yours is already deleted.
- 32 random characters can't realistically be guessed.

## 4. The website

### 4a. Signing in, and what the Site URL fixed

1. You type your email. Supabase emails you a link that points to **Supabase**.
2. You click it. Supabase checks the token in the link. Only your inbox received it, so the click proves it's you.
3. Supabase creates a **login pass**: "this is account X", signed by Supabase so it can't be forged or edited.
4. Supabase sends your browser on to **the Site URL**, with the pass attached. The website stores the pass, which keeps you signed in.

The Site URL was `localhost:3000`, which means "a website on this same computer." Nothing runs there on your laptop, so the browser landed on a broken page and the pass was lost. Setting it to `https://connections-tracker-rho.vercel.app` sends the pass to your real website.

Supabase only forwards to approved addresses for a reason. Otherwise a scammer could send you a real sign-in link that delivers your pass to their own site.

### 4b. Getting data

1. The page asks Supabase for data and attaches your pass.
2. The database reads the account id from the pass.
3. A rule on every table (Row Level Security) returns only rows whose `owner_id` matches that id.

With no pass, the answer is "permission denied". The publishable key built into the website gets nothing on its own; it only identifies the project.

### 4c. The "Allow new users to sign up" switch (now off)

| Email typed on the sign-in page | Switch on | Switch off |
|---|---|---|
| Has an account (yours) | Sends a link | Sends a link |
| Has no account | **Creates an account**, sends a link | Refused |

A stranger's account would never have shown your data, because 4b filters by account. But it could make its own pairing code (3c) and link its own chat, and your bot would then serve them. With the switch off, yours stays the only account.

## 5. The 21:00 reminder

1. The alarm clock runs and calls `daily-digest`. It uses a **second** Vault password, because the program faces the same question as in 3a: "is this really the alarm?"
2. The program finds every account with a linked chat (only yours), picks up to 5 due people, and sends them to your chat with buttons.
3. It records "sent" in `digest_log`. A second run at 21:10 sends only if the first one failed.
4. On Sundays it adds a weekly summary.

Tapping a button (✅ Done, ⏰ +3 days, 📝 Note) goes through exactly the same path as a message (section 3).

Each person's due date is their last contact (or the day you met) plus their reminder interval: 18 days for close, 40 for regular, 100 for light, or their own number. Logging a conversation updates the last-contact date automatically, so the timer restarts.

## 6. The chain, end to end

| Each link… | …is protected by |
|---|---|
| Only replies to your chat | The chat id in your `settings` row (3b) |
| That chat id can't be faked | The Telegram password (3a) |
| Only you could put it in that row | The pairing code (3c) |
| Only you can make a code | Being signed in on the website |
| Only you can sign in | The emailed link, sent only to your inbox (4a), and sign-ups being off (4c) |

Everything therefore rests on **your email account and your Telegram account**. Turn on two-step verification for both, and for Supabase, Vercel and GitHub.

## 7. Secrets and who can see what

| Secret | Where it is | What it protects |
|---|---|---|
| Bot token | Supabase function secret `TELEGRAM_BOT_TOKEN` | Control of the bot. It was replaced after it appeared in a chat. |
| Telegram password | Vault | Proves deliveries come from Telegram |
| Alarm password | Vault | Proves digest calls come from the alarm |
| Supabase secret key | Inside Supabase only, used by the two programs | Bypasses all rules. It is never in the website or the code. |

Who can see your data:

- **You.**
- **Supabase**, which stores it.
- **Telegram**, for what you send in the bot chat. Bot chats aren't end-to-end encrypted, so keep very sensitive notes on the website.
- **Vercel** sees no data.

## 8. When something changes or breaks

| Event | Effect |
|---|---|
| Laptop off | Nothing changes |
| Vercel down | Website down. Bot and reminders still work. |
| Supabase pauses the project after low activity | Everything stops. Press **Restore** in Supabase, and data, bot and schedule return. The daily reminder makes pausing less likely, but only a paid plan rules it out. |
| Bot token changed | Save it in Supabase secrets, then press **Connect another chat** in Settings |
| Free plan, no backups | Use **Settings > Download backup** now and then |
