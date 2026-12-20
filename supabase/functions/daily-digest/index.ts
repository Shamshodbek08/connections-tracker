import { dailyDigest } from '../_shared/digest.ts';
Deno.serve((req) => dailyDigest(req, (name) => Deno.env.get(name)));
