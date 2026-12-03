// Name discovery with a cold start: the bot begins knowing no names at all.
// The site's guess box is backed by a full autocomplete list, but a player only
// sees the names under the prefix they typed. This book mirrors that and keeps
// the surfaced names in memory only: a name is a probe that buys one feedback
// sample, not knowledge. The persistent knowledge base stores attributes alone.
const PREFIXES = 'abcdefghijklmnopqrstuvwxyz0123456789'.split('');
export class NameBook {
  constructor({ client, rng = Math.random } = {}) {
    this.client = client;
    this.rng = rng;
    this.names = new Map();
    this.prefixes = new Set();
    this.list = null;
    this.loading = null;
  }

  get knownCount() {
    return this.names.size;
  }

  get queriedPrefixes() {
    return this.prefixes.size;
  }

  async #fetchList() {
    if (this.list) return this.list;
    if (!this.loading) {
      this.loading = this.client.api('/players/list').then((res) => {
        if (res.status !== 200) throw new Error(`players/list failed: ${res.status} ${res.text}`);
        this.list = res.json.players;
        return this.list;
      }).finally(() => { this.loading = null; });
    }
    return this.loading;
  }

  /** Surface the names under one prefix, as typing that letter in the guess box would. */
  async discover(prefix) {
    const p = String(prefix).toLowerCase();
    const list = await this.#fetchList();
    const found = list.filter((x) => x.nickname.toLowerCase().startsWith(p));
    for (const x of found) this.names.set(x.id, { id: x.id, nickname: x.nickname });
    this.prefixes.add(p);
    return found;
  }

  /**
   * Pick a name to guess that the brain has never seen and this session has not
   * guessed. Iterates prefixes in a random order so a cold start spreads across
   * the name space instead of hammering one letter.
   */
  async nextUnknown({ excludeIds = new Set(), learned = {}, rng = this.rng } = {}) {
    const order = [...PREFIXES];
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    // Prefer prefixes never queried; fall back to the shuffled order afterwards.
    order.sort((a, b) => Number(this.prefixes.has(a)) - Number(this.prefixes.has(b)));
    for (const prefix of order) {
      const found = await this.discover(prefix);
      const pool = found.filter((x) => !excludeIds.has(x.id) && !learned[x.id]);
      if (pool.length) return pool[Math.floor(rng() * pool.length)];
    }
    // Every prefix has been surfaced: use any remembered name not yet guessed.
    const rest = [...this.names.values()].filter((x) => !excludeIds.has(x.id) && !learned[x.id]);
    return rest.length ? rest[Math.floor(rng() * rest.length)] : null;
  }
}