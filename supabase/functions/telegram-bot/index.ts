import { telegramBot } from '../_shared/telegram.ts';
Deno.serve((req) => telegramBot(req, (name) => Deno.env.get(name)));
