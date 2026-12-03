// csgofriberg PoW solver (mirrors server/src/services/pow.ts)
import crypto from 'node:crypto';

const DOMAIN = Buffer.from('csgofriberg-pow-v1\0', 'ascii');

function nonceBuffer(nonce) {
  const b = Buffer.allocUnsafe(8);
  b.writeBigUInt64LE(BigInt(nonce));
  return b;
}

export function modifiedSha256(challenge, nonce) {
  const first = crypto.createHash('sha256').update(DOMAIN).update(challenge).update(nonceBuffer(nonce)).digest();
  const mixed = Buffer.allocUnsafe(32);
  for (let i = 0; i < 32; i++) {
    mixed[i] = first[(i + 11) & 31] ^ first[i] ^ ((i * 29 + 0x5d) & 0xff);
  }
  return crypto.createHash('sha256').update(DOMAIN).update(mixed).digest();
}

export function hasLeadingZeroBits(digest, difficulty) {
  const whole = difficulty >> 3;
  for (let i = 0; i < whole; i++) if (digest[i] !== 0) return false;
  const rem = difficulty & 7;
  return rem === 0 || (digest[whole] & (0xff << (8 - rem))) === 0;
}

export function solve(challengeB64url, difficulty) {
  const challenge = Buffer.from(challengeB64url, 'base64url');
  for (let nonce = 0; ; nonce++) {
    if (hasLeadingZeroBits(modifiedSha256(challenge, nonce), difficulty)) return String(nonce);
  }
}
