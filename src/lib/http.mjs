// Minimal HTTP client for shnlfriberg.online: cookie jar + PoW + guest session
import { solve } from '../pow.mjs';

export const BASE = 'https://shnlfriberg.online';
export const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

export class Client {
  constructor({ base = BASE, ua = UA } = {}) {
    this.base = base;
    this.ua = ua;
    this.cookies = new Map();
    this.powExpiresAt = 0;
  }

  cookieHeader() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  absorb(res) {
    const raw = res.headers.getSetCookie?.() ?? [];
    for (const line of raw) {
      const [pair] = line.split(';');
      const idx = pair.indexOf('=');
      const name = pair.slice(0, idx).trim();
      const value = pair.slice(idx + 1).trim();
      if (!name) continue;
      if (value === '' || /Max-Age=0/i.test(line)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  async raw(path, { method = 'GET', body, headers = {} } = {}) {
    const res = await fetch(this.base + path, {
      method,
      headers: {
        'user-agent': this.ua,
        origin: this.base,
        referer: this.base + '/',
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(this.cookies.size ? { cookie: this.cookieHeader() } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    this.absorb(res);
    const text = await res.text();
    let json;
    try { json = text ? JSON.parse(text) : undefined; } catch { json = undefined; }
    return { status: res.status, json, text, headers: res.headers };
  }

  async pow({ profile } = {}) {
    const ch = await this.raw('/api/pow/challenge', { method: 'POST', body: profile ? { profile } : {} });
    // server answers {valid:true} when the current cookie is still good for a while
    if (ch.json?.valid) {
      this.powExpiresAt = (ch.json.expiresAt ?? Date.now() + 600_000) - 60_000;
      return ch.json;
    }
    if (!ch.json?.challenge) throw new Error('pow challenge failed: ' + ch.text);
    const nonce = solve(ch.json.challenge, ch.json.difficulty);
    const verify = await this.raw('/api/pow/verify', { method: 'POST', body: { id: ch.json.id, nonce } });
    if (verify.status !== 200) throw new Error('pow verify failed: ' + verify.text);
    this.powExpiresAt = Date.now() + (verify.json.expiresInMs ?? 600_000) - 60_000;
    return verify.json;
  }

  async api(path, { method = 'GET', body, headers = {}, retry = true } = {}) {
    if (!path.startsWith('/api/pow') && Date.now() > this.powExpiresAt) await this.pow();
    let res = await this.raw('/api' + path, { method, body, headers });
    if (retry && res.status === 428 && res.json?.code === 'POW_REQUIRED') {
      await this.pow();
      res = await this.raw('/api' + path, { method, body, headers });
    }
    return res;
  }

  dumpCookies() {
    return [...this.cookies];
  }

  loadCookies(pairs) {
    this.cookies = new Map(pairs ?? []);
  }

  get authenticated() {
    return this.cookies.has('csgofriberg_session');
  }

  async login(username, password) {
    const res = await this.api('/auth/login', {
      method: 'POST',
      body: { username, password },
      headers: { 'x-auth-expected': '1' },
    });
    if (res.status !== 200) throw new Error(`login failed: ${res.status} ${res.text}`);
    return res.json;
  }

  async guestSession() {
    if (this.cookies.has('csgofriberg_guest')) return;
    const res = await this.api('/auth/session', { method: 'POST', body: {} });
    if (res.status !== 200) throw new Error('guest session failed: ' + res.status + ' ' + res.text);
    this.guest = res.json?.guest;
    return res.json;
  }
}
