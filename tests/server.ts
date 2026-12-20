// A small stand-in for the Supabase API on top of a real Postgres engine, using the real migrations and privacy rules.
import { PGlite } from '@electric-sql/pglite';
import http from 'node:http';
import fs from 'node:fs';

export const USER = '00000000-0000-4000-8000-000000000001', OTHER = '00000000-0000-4000-8000-000000000002';
const dir = new URL('../supabase/migrations/', import.meta.url);

export async function startServer(port = 0) {
  const pg = new PGlite();
  await pg.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users (id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.uid', true), '')::uuid $$;
    grant usage on schema auth, public to anon, authenticated, service_role;
    create schema vault; create table vault.decrypted_secrets (name text, decrypted_secret text);
    create function vault.create_secret(s text, n text) returns void language sql as $$ insert into vault.decrypted_secrets values (n, s) $$;
    create schema net; create table net.calls (url text, headers jsonb, body jsonb);
    create function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int) returns bigint language sql as $$ insert into net.calls values (url, headers, body) returning 1::bigint $$;
    create schema cron; create table cron.jobs (name text, schedule text, command text);
    create function cron.schedule(a text, b text, c text) returns void language sql as $$ insert into cron.jobs values (a, b, c) $$;`);
  for (const f of fs.readdirSync(dir).sort()) await pg.exec(fs.readFileSync(new URL(f, dir), 'utf8').replace(/create extension[^;]+;/g, ''));
  await pg.exec(`select vault.create_secret('http://fn.test', 'project_url'); insert into auth.users values ('${USER}', 'me@example.test'), ('${OTHER}', 'other@example.test')`);

  const state = { fail: '' }; // name of a table whose writes should fail
  const id = (s: string) => '"' + s.replace(/"/g, '') + '"';
  const handle = async (req: http.IncomingMessage, raw: string) => {
    const u = new URL(req.url!, 'http://x'), parts = u.pathname.split('/').filter(Boolean), tok = String(req.headers.authorization || '').replace('Bearer ', '') || String(req.headers.apikey || '');
    const role = tok === 'service' ? 'service_role' : tok.startsWith('user:') ? 'authenticated' : 'anon', uid = tok.startsWith('user:') ? tok.slice(5) : '';
    const body = raw ? JSON.parse(raw) : null, vals: unknown[] = [], p = (v: unknown) => { vals.push(v); return '$' + vals.length };
    let sql: string;
    const types: Record<string, string> = {};
    if (parts[2] !== 'rpc') (await pg.query<{ c: string; t: string }>(`select attname c, format_type(atttypid, atttypmod) t from pg_attribute where attrelid = 'public.${id(parts[2])}'::regclass and attnum > 0`)).rows.forEach(r => { types[r.c] = r.t });
    const enc = (k: string, v: unknown) => `${p(v == null ? null : types[k] === 'jsonb' ? JSON.stringify(v) : Array.isArray(v) ? '{' + v.map(x => JSON.stringify(x)).join(',') + '}' : String(v))}::text::${types[k]}`;
    if (parts[2] === 'rpc' && state.fail === parts[3]) return [500, { code: 'XX000', message: 'simulated failure' }];
    if (parts[2] === 'rpc') sql = `select to_json(public.${id(parts[3])}(${Object.entries(body || {}).map(([k, v]) => `${id(k)} => ${typeof v === 'object' ? p(JSON.stringify(v)) + '::text::jsonb' : p(String(v)) + '::text' + (typeof v === 'number' ? '::bigint' : '')}`).join(', ')})) r`;
    else {
      const t = 'public.' + id(parts[2]), where: string[] = [], skip = ['select', 'order', 'limit', 'on_conflict', 'columns', 'offset'];
      for (const [k, v] of u.searchParams) if (!skip.includes(k)) {
        const m = v.match(/^(not\.)?(eq|neq|gt|gte|lt|lte|is|in)\.(.*)$/s)!; const op = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' }[m[2] as 'eq'];
        where.push((m[1] ? 'not ' : '') + (m[2] === 'is' ? `(${id(k)} is ${m[3]})` : m[2] === 'in' ? `(${id(k)} in (${m[3].slice(1, -1).split(',').map(x => enc(k, x.replace(/"/g, ''))).join(',')}))` : `(${id(k)} ${op} ${enc(k, m[3])})`));
      }
      const w = where.length ? ' where ' + where.join(' and ') : '', prefer = String(req.headers.prefer || '');
      if (req.method !== 'GET' && (state.fail === parts[2] || (parts[2] === 'rpc' && state.fail === parts[3]))) return [500, { code: 'XX000', message: 'simulated failure' }];
      if (req.method === 'GET') {
        const o = u.searchParams.get('order'), l = u.searchParams.get('limit');
        sql = `select * from ${t}${w}${o ? ' order by ' + o.split(',').map(x => { const [c, ...r] = x.split('.'); return id(c) + (r.includes('desc') ? ' desc' : '') + (r.includes('nullslast') ? ' nulls last' : r.includes('nullsfirst') ? ' nulls first' : '') }).join(',') : ''}${l ? ' limit ' + +l : ''}`;
      } else if (req.method === 'POST') {
        const rows = Array.isArray(body) ? body : [body], cols = Object.keys(rows[0]), c = u.searchParams.get('on_conflict');
        sql = `insert into ${t} (${cols.map(id)}) values ${rows.map(r => `(${cols.map(k => enc(k, r[k]))})`)}` + (prefer.includes('merge-duplicates') ? ` on conflict (${c!.split(',').map(id)}) do update set ${cols.map(k => `${id(k)} = excluded.${id(k)}`)}` : prefer.includes('ignore-duplicates') ? ' on conflict do nothing' : '');
      } else if (req.method === 'PATCH') sql = `update ${t} set ${Object.keys(body).map(k => `${id(k)} = ${enc(k, body[k])}`)}${w}`;
      else sql = `delete from ${t}${w}`;
      if (req.method !== 'GET' && prefer.includes('return=representation')) sql += ' returning *';
    }
    try {
      const rows = await pg.transaction(async tx => { await tx.exec(`select set_config('request.uid', '${uid.replace(/[^\w-]/g, '')}', true); set local role ${role}; set local datestyle = iso`); return (await tx.query<Record<string, unknown>>(`select to_json(q) j from (${/^(select)/.test(sql) ? sql : 'select 1'}) q`, /^select/.test(sql) ? vals : []).then(async r => /^select/.test(sql) ? r : tx.query<Record<string, unknown>>(/returning \*$/.test(sql) ? `with q as (${sql}) select to_json(q) j from q` : sql, vals))).rows.map(r => r.j as any) });
      if (parts[2] === 'rpc') return [200, rows[0].r];
      if (String(req.headers.accept).includes('vnd.pgrst.object')) return rows.length === 1 ? [200, rows[0]] : [406, { code: 'PGRST116', message: 'not one row', details: `The result contains ${rows.length} rows` }];
      return [req.method === 'POST' ? 201 : 200, rows];
    } catch (e: any) { return [e.code === '42501' ? 403 : e.code === '23505' ? 409 : 400, { code: e.code, message: e.message }] }
  };
  let queue: Promise<unknown> = Promise.resolve();
  const server = http.createServer((req, res) => {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
    if (req.method === 'OPTIONS') return void res.writeHead(204, cors).end();
    if (req.url!.startsWith('/auth/')) return void res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }).end(JSON.stringify({ id: USER, email: 'me@example.test', aud: 'authenticated' }));
    let raw = ''; req.on('data', d => raw += d).on('end', () => { queue = queue.then(async () => { const [s, b] = await handle(req, raw) as [number, unknown]; res.writeHead(s, { ...cors, 'Content-Type': 'application/json' }).end(JSON.stringify(b ?? null)) }).catch(e => { console.error('test server', req.method, req.url, e); res.writeHead(500, cors).end('{}') }) });
  });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', r));
  return { pg, state, url: `http://127.0.0.1:${(server.address() as any).port}`, close: () => { server.closeAllConnections(); server.close(); return pg.close() } };
}
