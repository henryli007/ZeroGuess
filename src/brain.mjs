// Zero-knowledge brain. It starts with no roster at all: names arrive one prefix at
// a time (see names.mjs) and attributes only from in-game feedback. Guess selection
// is an expected-information-gain search over the players it has already met.
import fs from 'node:fs';
import path from 'node:path';

const DATA = path.resolve(import.meta.dirname, '../data');
const DEFAULT_STORE = path.join(DATA, 'learned.json');

const NUM_CLOSE = { age: 3, majorChampionships: 1, majorAppearances: 1 };
const FIELDS = ['nationality', 'region', 'team', 'age', 'role', 'majorChampionships', 'majorAppearances', 'isActive'];
const NUMERIC = ['age', 'majorChampionships', 'majorAppearances'];

// While less than this share of the surfaced names is known, a candidate set larger
// than the remaining budget cannot be enumerated in time: spend the guess on a new
// name instead. 0 disables the rule. Tuned by the sequential replay in the test log.
export let EXPLORE_COVERAGE = Number(process.env.EXPLORE_COVERAGE ?? 0.7);
export function setExploreCoverage(v) { EXPLORE_COVERAGE = Number(v); }

const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};

const levelToken = (a, b) => (a === b ? 0 : 1);

export class Brain {
  constructor({ storePath = DEFAULT_STORE } = {}) {
    this.storePath = storePath;
    const stored = readJson(storePath, { players: {}, stats: { games: 0, wins: 0, guesses: 0 } });
    this.players = stored.players ?? {};
    this.stats = stored.stats ?? { games: 0, wins: 0, guesses: 0 };
    this.sessionNew = 0;
  }

  get learnedCount() {
    return Object.keys(this.players).length;
  }

  static isComplete(p) {
    return p && FIELDS.every((f) => p[f] !== undefined);
  }

  /** Record a player's attribute vector from a guess feedback. */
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

  /** Turtle-soup answers come with every field. */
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
      else neq('team', guess.team); // 'close' means the team is in the target's history
    }
    if (a.role) {
      if (a.role.level === 'correct') eq('role', guess.role);
      else neq('role', guess.role);
    }
    if (a.isActive) {
      if (a.isActive.level === 'correct') eq('isActive', Boolean(guess.isActive));
      else neq('isActive', Boolean(guess.isActive));
    }
    for (const field of NUMERIC) {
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

  /** Compact feedback signature for two known players, used for information gain. */
  static signatureCode(g, t) {
    // nationality: 0 same, 1 same region, 2 different
    const nat = g.nationality === t.nationality ? 0 : (g.region && g.region === t.region ? 1 : 2);
    let code = nat;
    code = (code << 1) | levelToken(g.region, t.region);
    code = (code << 1) | levelToken(g.team, t.team);
    code = (code << 1) | levelToken(g.role, t.role);
    code = (code << 1) | levelToken(Boolean(g.isActive), Boolean(t.isActive));
    for (const field of NUMERIC) {
      const range = NUM_CLOSE[field];
      const d = Number(t[field]) - Number(g[field]);
      let bucket;
      if (d === 0) bucket = 0;
      else if (Math.abs(d) <= range) bucket = d > 0 ? 1 : 2;
      else bucket = d > 0 ? 3 : 4;
      code = (code << 3) | bucket;
    }
    return code;
  }

  /** Server-shaped feedback for a guess against a known target (simulation only). */
  static feedbackFor(guess, target) {
    const text = (a, b) => ({ value: a, level: a === b ? 'correct' : 'wrong' });
    const nat = guess.nationality === target.nationality
      ? { value: guess.nationality, level: 'correct' }
      : (guess.region && guess.region === target.region
        ? { value: guess.nationality, level: 'close' }
        : { value: guess.nationality, level: 'wrong' });
    const num = (field) => {
      const g = Number(guess[field]);
      const t = Number(target[field]);
      const range = NUM_CLOSE[field];
      const d = t - g;
      if (d === 0) return { value: g, level: 'correct' };
      return { value: g, level: Math.abs(d) <= range ? 'close' : 'wrong', hint: d > 0 ? 'higher' : 'lower' };
    };
    return {
      playerId: guess.id,
      nickname: guess.nickname,
      correct: guess.id === target.id,
      attributes: {
        nationality: nat,
        region: text(guess.region, target.region),
        team: text(guess.team, target.team),
        age: num('age'),
        role: text(guess.role, target.role),
        majorChampionships: num('majorChampionships'),
        majorAppearances: num('majorAppearances'),
        isActive: { value: Boolean(guess.isActive), level: Boolean(guess.isActive) === Boolean(target.isActive) ? 'correct' : 'wrong' },
      },
    };
  }

  candidatesFrom(history, excluded) {
    const cs = [];
    for (const fb of history) cs.push(...Brain.constraintsFrom(fb));
    return Object.values(this.players).filter((p) => !excluded.has(p.id) && Brain.matches(p, cs));
  }

  /**
   * Pick the next guess among players already met. Maximises expected entropy
   * reduction over the candidate set, with a bonus for guesses that can win now.
   * Returns null when nothing is known yet (the caller should explore a new name).
   */
  nextGuess({ history = [], excluded = new Set(), population = 0, remaining = 8 } = {}) {
    const possible = this.candidatesFrom(history, excluded);
    if (!possible.length) return null;
    if (possible.length === 1) return { player: possible[0], reason: 'deduced' };
    if (EXPLORE_COVERAGE > 0 && population > 0 && possible.length > remaining) {
      const coverage = this.learnedCount / population;
      if (coverage < EXPLORE_COVERAGE) return null;
    }
    const complete = possible.filter(Brain.isComplete);
    if (!complete.length) return { player: possible[0], reason: 'candidate' };
    return { player: this.#infoGainPick(complete, excluded), reason: 'info-gain' };
  }

  /** Baseline used by the offline benchmark: pick by per-attribute entropy only. */
  legacyGuess({ history = [], excluded = new Set() } = {}) {
    const cands = this.candidatesFrom(history, excluded).filter(Brain.isComplete);
    if (!cands.length) return null;
    if (cands.length === 1) return { player: cands[0], reason: 'deduced' };
    return { player: this.#entropyPick(cands), reason: 'entropy' };
  }

  #infoGainPick(cands, excluded) {
    // Guessing a known candidate both can win now and carries information; probing
    // with non-candidates costs a turn and loses the chance to hit, which the
    // offline benchmark shows is not worth it in this game.
    const pool = cands;
    const n = cands.length;
    let best = cands[0];
    let bestScore = -Infinity;
    for (const g of pool) {
      const groups = new Map();
      for (const t of cands) {
        const k = Brain.signatureCode(g, t);
        groups.set(k, (groups.get(k) ?? 0) + 1);
      }
      let h = 0;
      for (const count of groups.values()) {
        const p = count / n;
        h -= p * Math.log2(p);
      }
      // Expected size of the bucket the answer falls into. Minimising this is
      // what actually reduces the number of remaining guesses; entropy alone
      // prefers a few huge buckets plus many singletons.
      let expected = 0;
      for (const count of groups.values()) expected += (count * count) / n;
      const score = -expected;
      if (score > bestScore) { bestScore = score; best = g; }
    }
    return best;
  }

  /** Legacy heuristic: prefer the player whose attribute buckets are least surprising. */
  #entropyPick(candidates) {
    const buckets = new Map();
    for (const field of FIELDS) {
      const counts = new Map();
      const keyOf = (p) => (field === 'age' ? Math.round(p[field] / 2) : `${p[field]}`);
      for (const p of candidates) counts.set(keyOf(p), (counts.get(keyOf(p)) ?? 0) + 1);
      buckets.set(field, { counts, keyOf });
    }
    let best = candidates[0];
    let bestScore = -Infinity;
    for (const p of candidates) {
      let score = 0;
      for (const { counts, keyOf } of buckets.values()) {
        const prob = (counts.get(keyOf(p)) ?? 0) / candidates.length;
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

  /** Merge learned players into the store (two bots may run in one process). */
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