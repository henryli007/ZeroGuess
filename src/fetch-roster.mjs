// Fetch the autocomplete roster (id + nickname only, no attributes) from the live site.
import fs from 'node:fs';
import path from 'node:path';
import { Client } from './lib/http.mjs';

const DATA = path.resolve(import.meta.dirname, '../data');
fs.mkdirSync(DATA, { recursive: true });

const client = new Client();
await client.pow();
await client.guestSession();
const res = await client.api('/players/list');
if (res.status !== 200) throw new Error(`roster fetch failed: ${res.status} ${res.text}`);
const versioned = res.json;
const roster = { version: versioned.version, fetchedAt: new Date().toISOString(), players: versioned.players };
fs.writeFileSync(path.join(DATA, 'roster.json'), JSON.stringify(roster));
console.log(`roster v${roster.version}: ${roster.players.length} names`);
