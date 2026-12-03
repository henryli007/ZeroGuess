// Show what a guest gets from random matchmaking (expects EMAIL_VERIFICATION_REQUIRED).
import { RoomBot } from './room-bot.mjs';
const bot = await new RoomBot('guest').connect();
const res = await bot.emit('match:start', { dbType: 'beginner', anonymous: false });
console.log('match:start ack ->', JSON.stringify(res));
bot.close();
process.exit(0);
