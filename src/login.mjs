// Verify credentials against the live site and print the account profile.
import { Client } from './lib/http.mjs';

const [, , username, password] = process.argv;
if (!username || !password) {
  console.error('usage: node login.mjs <username> <password>');
  process.exit(1);
}

const client = new Client();
try {
  const res = await client.login(username, password);
  console.log('logged in:', JSON.stringify(res.user ?? res));
  const me = await client.api('/auth/me');
  console.log('GET /api/auth/me ->', me.status, me.text);
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
