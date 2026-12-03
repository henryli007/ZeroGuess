// Two bot guests play a BO1 room against each other.
import { RoomBot } from './room-bot.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dbType = process.argv[2] || 'beginner';

const host = await new RoomBot('host').connect();
const guest = await new RoomBot('guest').connect();

const room = await host.createRoom({ dbType, boType: 1, totalRounds: 1, maxPlayers: 2 });
await sleep(500);
await guest.joinRoom(room.id);
await sleep(300);
await guest.ready(true);
await sleep(800);
console.log('room status before start:', host.room?.status, 'players:', host.room?.players?.length);

await host.startMatch();
console.log('match started');

const deadline = Date.now() + 150_000;
while (Date.now() < deadline) {
  if (host.matchOver && guest.matchOver) break;
  await sleep(1000);
}

console.log('\n=== result ===');
console.log('host match:', JSON.stringify(host.matchOver));
console.log('guest match:', JSON.stringify(guest.matchOver));
console.log('host rounds solved:', host.history.length, 'last:', host.history.at(-1)?.correct);
console.log('guest rounds solved:', guest.history.length, 'last:', guest.history.at(-1)?.correct);
host.close(); guest.close();
process.exit(0);
