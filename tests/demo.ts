// Runs the web app's backend locally with made-up people: node tests/demo.ts
import { startServer, USER } from './server.ts';
const s = await startServer(54999);
await s.pg.exec(`insert into people (owner_id, name, role, met_on, tier, working_on, next_step, next_step_due, tags) values
 ('${USER}', 'Ali Khan', 'MAE year 3, robotics team', hkt_today() - 60, 'close', 'building a drone gimbal', 'send him the actuator paper', hkt_today() - 2, '{robotics}'),
 ('${USER}', 'Mei Lin', 'CS year 1', hkt_today() - 45, 'regular', 'a compiler for fun', null, null, '{class}'),
 ('${USER}', 'Prof. Wong', 'Thermodynamics', hkt_today() - 10, 'light', null, null, null, '{professor}')`);
await s.pg.exec(`insert into interactions (owner_id, person_id, happened_on, kind, note) select '${USER}', id, hkt_today() - 30, 'coffee', 'Talked about his UROP' from people where name = 'Ali Khan'`);
// Test switch: GET /fail/people makes saves to that table fail, GET /fail/ turns it off.
import http from 'node:http';
http.createServer((q, r) => { s.state.fail = q.url!.replace('/fail/', ''); r.writeHead(200, { 'Access-Control-Allow-Origin': '*' }).end('ok') }).listen(54998, '127.0.0.1');
console.log('demo backend on', s.url);
