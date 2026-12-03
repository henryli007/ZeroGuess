// Create an account on the live site.
// NOTE: production enforces GeeTest v4 human verification on /auth/register, so this
// script can only complete when the deployment has captcha disabled (e.g. local dev)
// or when the operator supplies a valid GeeTest proof. It does not bypass anything.
import { Client } from './lib/http.mjs';

const [, , username, password, email] = process.argv;
if (!username || !password) {
  console.error('usage: node register.mjs <username> <password(>=10)> [email]');
  process.exit(1);
}

const client = new Client();
await client.guestSession().catch(() => {});
const body = { username, password };
if (email) body.email = email;

// registration uses its own, harder PoW profile passed as headers
const challenge = await client.raw('/api/pow/challenge', { method: 'POST', body: { profile: 'register' } });
const { solve } = await import('./pow.mjs');
const nonce = solve(challenge.json.challenge, challenge.json.difficulty);

const res = await client.raw('/api/auth/register', {
  method: 'POST',
  body,
  headers: { 'x-register-pow-id': challenge.json.id, 'x-register-pow-nonce': nonce },
});

console.log('GET  /api/auth/register ->', res.status, res.text);
if (res.status === 200) {
  console.log('cookies:', [...client.cookies.keys()].join(', '));
} else if (res.json?.code === 'GEETEST_REQUIRED') {
  console.log('\nBlocked: the deployment requires a GeeTest v4 captcha proof for registration.');
  console.log('Create the account in a browser (or ask the operator), then use login.mjs.');
}
