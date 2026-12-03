// Log in with a real account (reusing a saved session), join the random matchmaking
// queue, and play whatever room the server puts us in.
import fs from 'node:fs';
import path from 'node:path';
import { Client } from './lib/http.mjs';
import { RoomBot } from './room-bot.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const [, , username, password, mode = 'beginner', waitSec = '120'] = process.argv;
// No credentials is fine when data/session.json still holds a valid login.


const DATA = path.resolve(import.meta.dirname, '../data');
const SESSION = path.join(DATA, 'session.json');

async function restore() {
  const client = new Client();
  try { client.loadCookies(JSON.parse(fs.readFileSync(SESSION, 'utf8')).cookies); } catch {}
  if (client.authenticated) {
    const me = await client.api('/auth/me');
    if (me.status === 200) {
      console.log('session reused:', me.text.slice(0, 120));
      return client;
    }
    client.cookies.clear();
  }
  if (!username || !password) throw new Error('no valid session and no credentials given');
  await client.pow();
  const res = await client.login(username, password);
  fs.writeFileSync(SESSION, JSON.stringify({ cookies: client.dumpCookies() }), { mode: 0o600 });
  console.log('logged in:', JSON.stringify(res.user ?? res));
  return client;
}

const client = await restore();
const bot = await new RoomBot(username || 'agent', { client }).connect();

let found = false;
let everConnected = true;
bot.socket.on('match:found', () => { found = true; console.log('match:found'); });
bot.socket.on('disconnect', (reason) => {
  console.log('socket disconnected:', reason);
  everConnected = false;
});
bot.socket.on('connect_error', (err) => console.log('connect_error:', err.message));
bot.socket.on('connect', async () => {
  if (!everConnected) {
    everConnected = true;
    console.log('socket reconnected');
    found = false;
  }
});

const stopped = { value: false };
process.on('SIGTERM', () => { stopped.value = true; });
process.on('SIGINT', () => { stopped.value = true; });

const deadline = Date.now() + Number(waitSec) * 1000;
let waitingSince = Date.now();
let matchesPlayed = 0;
const heartbeat = setInterval(() => {
  if (found) return;
  console.log(`[waiting ${Math.round((Date.now() - waitingSince) / 1000)}s] connected=${bot.socket.connected}`);
}, 60_000);

while (!stopped.value && Date.now() < deadline) {
  // join the queue (retry if the previous room is still attached)
  let ack = await bot.queue(mode);
  while (ack.room && !ack.queued) {
    console.log('still in room', ack.room.id, '- leaving');
    await bot.leaveRoom();
    await sleep(1500);
    ack = await bot.queue(mode);
  }
  console.log('queue ack:', JSON.stringify(ack));
  found = false;
  waitingSince = Date.now();

  while (!found && !stopped.value && Date.now() < deadline) await sleep(1000);
  if (!found) break;

  matchesPlayed += 1;
  const playDeadline = Date.now() + 15 * 60_000;
  while (!stopped.value && !bot.matchOver && Date.now() < playDeadline) await sleep(1000);
  console.log('match over:', JSON.stringify(bot.matchOver));
  console.log(`learned ${bot.brain.learnedCount} players`);
  await bot.leaveRoom().catch(() => {});
  await sleep(2000);
  if (!bot.matchOver) break; // match never finished (timeout) -> stop rather than loop
}

clearInterval(heartbeat);
if (matchesPlayed === 0) console.log('no opponent within', waitSec, 's');
console.log(`matches played: ${matchesPlayed}`);
console.log('cancel ack:', JSON.stringify(await bot.emit('match:cancel', {})));
bot.close();
process.exit(0);
