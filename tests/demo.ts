// Runs the web app's backend locally with made-up people: node tests/demo.ts
import { startServer, USER } from './server.ts';
const s = await startServer(54999);
await s.pg.exec(`insert into people (owner_id, name, nickname, role, how_met, met_on, tier, working_on, next_step, next_step_due, contact_handle, tags) values
 ('${USER}', 'Ali Khan', null, 'MAE year 3, robotics team', 'Robotics team intro meeting, at the atrium', hkt_today() - 60, 'close', E'Building a drone gimbal for the robotics competition\nWants to do a PhD in control systems', 'send him the actuator paper', hkt_today() - 2, '@ali_k', '{robotics}'),
 ('${USER}', 'Mei Lin', null, 'CS year 1', 'Sat next to each other in MATH1013', hkt_today() - 45, 'regular', 'Writing a small compiler for fun', null, null, null, '{class}'),
 ('${USER}', 'Daniel Okafor', 'Dan', 'Product intern at a fintech startup', 'Startup career fair', hkt_today() - 120, 'regular', 'Recruiting for summer interns', 'ask about the internship timeline', hkt_today() + 5, 'daniel@example.com', '{startup,career}'),
 ('${USER}', 'Sofia Rossi', null, 'Exchange student, architecture', 'Hall orientation night', hkt_today() - 25, 'close', 'Leaving after this semester', null, null, null, '{hall}'),
 ('${USER}', 'Prof. Wong', null, 'Thermodynamics', 'Office hours', hkt_today() - 10, 'light', null, null, null, null, '{professor}')`);
await s.pg.exec(`insert into interactions (owner_id, person_id, happened_on, kind, note)
 select '${USER}'::uuid, id, hkt_today() - 30, 'coffee', 'Talked about his UROP and the drone competition' from people where name = 'Ali Khan'
 union all select '${USER}', id, hkt_today() - 52, 'class', 'Worked on the lab report together' from people where name = 'Ali Khan'
 union all select '${USER}', id, hkt_today() - 50, 'message', 'Sent her the compiler book link' from people where name = 'Mei Lin'
 union all select '${USER}', id, hkt_today() - 3, 'event', 'Hall dinner' from people where name = 'Sofia Rossi'
 union all select '${USER}', id, hkt_today() - 4, 'call', 'Quick call about internships' from people where name = 'Daniel Okafor'`);
await s.pg.exec(`update people set birthday_month = extract(month from hkt_today() + 3), birthday_day = extract(day from hkt_today() + 3), birth_year = 2004, birthday_plan = 'Dinner at the dim sum place and a book on control systems' where name = 'Ali Khan';
 update people set birthday_month = extract(month from hkt_today() + 1), birthday_day = extract(day from hkt_today() + 1) where name = 'Sofia Rossi';
 update people set birthday_month = 7, birthday_day = 4 where name = 'Mei Lin'`);
// Test switch: GET /fail/people makes saves to that table fail, GET /fail/ turns it off.
import http from 'node:http';
http.createServer((q, r) => { s.state.fail = q.url!.replace('/fail/', ''); r.writeHead(200, { 'Access-Control-Allow-Origin': '*' }).end('ok') }).listen(54998, '127.0.0.1');
console.log('demo backend on', s.url);
