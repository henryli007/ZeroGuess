// Zero-knowledge brain: the bot starts knowing only player *names* (the autocomplete
// roster) and learns attributes exclusively from in-game feedback, persisting them
// across matches in data/learned.json.
import fs from 'node:fs';
import path from 'node:path';

const DATA = path.resolve(import.meta.dirname, '../data');
const DEFAULT_STORE = path.join(DATA, 'learned.json');

const NUM_CLOSE = { age: 3, majorChampionships: 1, majorAppearances: 1 };
const FIELDS = ['nationality', 'region', 'team', 'age', 'role', 'majorChampionships', 'majorAppearances', 'isActive'];

const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};

export function loadRoster() {
  const file = path.join(DATA, 'roster.json');
  const data = readJson(file, null);
  if (!data) throw new Error('missing data/roster.json (run: npm run roster)');
  return data.players;
}

export class Brain {
  constructor({ storePath = DEFAULT_STORE, roster = loadRoster() } = {}) {
    this.storePath = storePath;
    this.roster = roster;
    this.byId = new Map(roster.map((p) => [p.id, p]));
    const stored = readJson(storePath, { players: {}, stats: { games: 0, wins: 0, guesses: 0 } });
    this.players = stored.players ?? {};
    this.stats = stored.stats ?? { games: 0, wins: 0, guesses: 0 };
    this.sessionNew = 0;
  }

  get learnedCount() {
    return Object.keys(this.players).length;
  }

  /** Record a player's full attribute vector, learned from a visible guess feedback. */
  learnFromFeedback(fb) {
    const a = fb.attributes ?? {};
    const row = { id: fb.playerId, nickname: fb.nickname };
    let complete = true;
    for (const field of FIELDS) {
      const value = a[field]?.value;
      if (value === undefined) { complete = false; continue; }
      row[field] = field === 'isActive' ? Boolean(value) : value;
    }
    return this.#savePlayer(row, complete);
  }

  /** Turtle-soup answers come with every field, so this one is complete. */
  learnAnswerFull(answer) {
    if (!answer?.id) return;
    return this.#savePlayer({ ...answer, isActive: Boolean(answer.isActive) }, true);
  }

  /** The answer is shown at the end of a round; it lacks age/isActive. */
  learnAnswer(answer) {
    if (!answer?.id) return;
    const row = {
      id: answer.id,
      nickname: answer.nickname,
      nationality: answer.nationality,
      region: answer.region,
      team: answer.team,
      role: answer.role,
      majorChampionships: answer.majorChampionships,
      majorAppearances: answer.majorAppearances,
    };
    return this.#savePlayer(row, false);
  }

  #savePlayer(row, complete) {
    const prev = this.players[row.id] ?? {};
    const merged = { ...prev, ...row };
    merged.complete = Boolean(complete || prev.complete);
    const changed = JSON.stringify(prev) !== JSON.stringify(merged);
    this.players[row.id] = merged;
    if (changed) this.sessionNew += 1;
    return changed;
  }

  /** Turn a guess + its feedback into predicates the answer must satisfy. */
  static constraintsFrom(fb) {
    const a = fb.attributes ?? {};
    const guess = {};
    for (const field of FIELDS) {
      const v = a[field]?.value;
      if (v !== undefined) guess[field] = field === 'isActive' ? Boolean(v) : v;
    }
    const cs = [];
    const eq = (field, value) => cs.push({ op: 'eq', field, value });
    const neq = (field, value) => cs.push({ op: 'neq', field, value });
    const gte = (field, value) => cs.push({ op: 'gte', field, value });
    const lte = (field, value) => cs.push({ op: 'lte', field, value });

    if (a.nationality) {
      if (a.nationality.level === 'correct') eq('nationality', a.nationality.value);
      else {
        neq('nationality', a.nationality.value);
        if (guess.region !== undefined) {
          if (a.nationality.level === 'close') eq('region', guess.region);
          else neq('region', guess.region);
        }
      }
    }
    if (a.region && a.region.level) {
      if (a.region.level === 'correct') eq('region', guess.region);
      else if (a.region.level === 'wrong') neq('region', guess.region);
    }
    if (a.team) {
      if (a.team.level === 'correct') eq('team', guess.team);
      else neq('team', guess.team); // 'close' = guess.team appears in target history, unknowable here
    }
    if (a.role) {
      if (a.role.level === 'correct') eq('role', guess.role);
      else neq('role', guess.role);
    }
    if (a.isActive) {
      if (a.isActive.level === 'correct') eq('isActive', Boolean(guess.isActive));
      else neq('isActive', Boolean(guess.isActive));
    }
    for (const field of ['age', 'majorChampionships', 'majorAppearances']) {
      const f = a[field];
      if (!f || !f.level) continue;
      const v = Number(guess[field]);
      const range = NUM_CLOSE[field];
      if (f.level === 'correct') eq(field, v);
      else if (f.level === 'close') { gte(field, v - range); lte(field, v + range); neq(field, v); }
      else if (f.hint === 'higher') gte(field, v + range + 1);
      else if (f.hint === 'lower') lte(field, v - range - 1);
    }
    return cs;
  }

  static matches(player, constraints) {
    for (const c of constraints) {
      const value = player[c.field];
      if (value === undefined) return false;
      if (c.op === 'eq' && value !== c.value) return false;
      if (c.op === 'neq' && value === c.value) return false;
      if (c.op === 'gte' && !(value >= c.value)) return false;
      if (c.op === 'lte' && !(value <= c.value)) return false;
    }
    return true;
  }

  candidatesFrom(history, excluded) {
    const cs = [];
    for (const fb of history) cs.push(...Brain.constraintsFrom(fb));
    const list = Object.values(this.players).filter((p) => !excluded.has(p.id) && Brain.matches(p, cs));
    return list;
  }

  /** Pick the next guess. Returns { player, reason }. */
  nextGuess({ history = [], excluded = new Set(), rng = Math.random } = {}) {
    const cands = this.candidatesFrom(history, excluded);
    const remaining = Math.max(1, 8 - history.length);

    if (cands.length === 1) return { player: cands[0], reason: 'deduced' };
    if (cands.length > 1 && cands.length <= remaining) {
      return { player: this.#entropyPick(cands), reason: 'candidate' };
    }

    const unlearned = this.roster.filter((p) => !this.players[p.id] && !excluded.has(p.id));
    if (unlearned.length) return { player: this.#typingPick(unlearned, rng), reason: 'explore' };

    const pool = cands.length ? cands : Object.values(this.players).filter((p) => !excluded.has(p.id));
    return { player: this.#entropyPick(pool.length ? pool : this.roster), reason: 'fallback' };
  }

  /** Mimic the autocomplete UX: pick a starting letter first, then a name under it. */
  #typingPick(unlearned, rng) {
    const byPrefix = new Map();
    for (const p of unlearned) {
      const key = (p.nickname[0] ?? '#').toLowerCase();
      if (!byPrefix.has(key)) byPrefix.set(key, []);
      byPrefix.get(key).push(p);
    }
    const prefixes = [...byPrefix.keys()];
    const prefix = prefixes[Math.floor(rng() * prefixes.length)];
    const bucket = byPrefix.get(prefix);
    return bucket[Math.floor(rng() * bucket.length)];
  }

  #entropyPick(candidates) {
    const buckets = new Map();
    for (const field of FIELDS) {
      const counts = new Map();
      const keyOf = (p) => (field === 'age' ? Math.round(p[field] / 2) : `${p[field]}`);
      for (const p of candidates) {
        const k = keyOf(p);
        counts.set(k, (counts.get(k) ?? 0) + 1);
      }
      buckets.set(field, { counts, keyOf });
    }
    let best = candidates[0];
    let bestScore = -Infinity;
    for (const p of candidates) {
      let score = 0;
      for (const { counts, keyOf } of buckets.values()) {
        const k = keyOf(p);
        const prob = (counts.get(k) ?? 0) / candidates.length;
        score -= prob * Math.log2(prob);
      }
      if (score > bestScore) { bestScore = score; best = p; }
    }
    return best;
  }

  recordGame(won, guessCount) {
    this.stats.games += 1;
    this.stats.guesses += guessCount;
    if (won) this.stats.wins += 1;
  }

  /** Merge our learned players into the store (two bots may run in one process). */
  flush() {
    const stored = readJson(this.storePath, { players: {}, stats: { games: 0, wins: 0, guesses: 0 } });
    const old = stored.players ?? {};
    stored.players = { ...old };
    for (const [id, row] of Object.entries(this.players)) {
      const prev = old[id];
      stored.players[id] = prev?.complete && !row.complete ? prev : { ...prev, ...row };
    }
    const past = stored.stats ?? { games: 0, wins: 0, guesses: 0 };
    stored.stats = this.stats.games >= past.games ? this.stats : past;
    fs.writeFileSync(this.storePath + '.tmp', JSON.stringify(stored));
    fs.renameSync(this.storePath + '.tmp', this.storePath);
  }
}

export const describeGuess = (p) => `${p.nickname} (${p.team ?? '?'}, ${p.age ?? '?'})`;
