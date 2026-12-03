// Compare guess-selection policies with full knowledge and uniform targets.
// No network: replays feedback with the server's comparison rules.
import fs from 'node:fs';
import path from 'node:path';
import { Brain } from './brain.mjs';

const DATA = path.resolve(import.meta.dirname, '../data');
const TARGETS = Number(process.argv[2] || 120);
const MAX = 8;

const store = JSON.parse(fs.readFileSync(path.join(DATA, 'learned.json'), 'utf8'));
const universe = Object.values(store.players).filter(Brain.isComplete);
if (universe.length < 100) throw new Error('not enough complete players');

let seed = 0x9e3779b9;
const rnd = () => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** Bucket counts for guessing g against candidate set C. */
function partitions(g, C) {
  const groups = new Map();
  for (const t of C) {
    if (t.id === g.id) continue;
    const k = Brain.signatureCode(g, t);
    groups.set(k, (groups.get(k) ?? 0) + 1);
  }
  return [...groups.values()];
}

let pickSeed = 0x85ebca6b;
const pickRnd = () => {
  pickSeed |= 0; pickSeed = (pickSeed + 0x6d2b79f5) | 0;
  let t = Math.imul(pickSeed ^ (pickSeed >>> 15), 1 | pickSeed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const policies = {
  random(C) {
    return C[Math.floor(pickRnd() * C.length)];
  },
  entropy(C) {
    // legacy: score a player by the entropy of the attribute buckets it sits in
    const fields = ['nationality', 'region', 'team', 'age', 'role', 'majorChampionships', 'majorAppearances', 'isActive'];
    let best = C[0], bestScore = -Infinity;
    for (const field of fields) {
      const counts = new Map();
      const keyOf = (p) => (field === 'age' ? Math.round(p[field] / 2) : String(p[field]));
      for (const p of C) counts.set(keyOf(p), (counts.get(keyOf(p)) ?? 0) + 1);
      for (const p of C) {
        const q = (counts.get(keyOf(p)) ?? 0) / C.length;
        p.__s = (p.__s ?? 0) - q * Math.log2(q);
      }
    }
    for (const p of C) { if (p.__s > bestScore) { bestScore = p.__s; best = p; } }
    for (const p of C) delete p.__s;
    return best;
  },
  minExpected(C) {
    let best = C[0], bestScore = Infinity;
    for (const g of C) {
      const counts = partitions(g, C);
      let e = 0;
      for (const c of counts) e += (c * c) / C.length;
      if (e < bestScore) { bestScore = e; best = g; }
    }
    return best;
  },
  minimax(C) {
    let best = C[0], bestScore = Infinity;
    for (const g of C) {
      const counts = partitions(g, C);
      const max = counts.length ? Math.max(...counts) : 0;
      const e = counts.reduce((s, c) => s + (c * c) / C.length, 0);
      const score = max + e / 1000;
      if (score < bestScore) { bestScore = score; best = g; }
    }
    return best;
  },
  expectedLog(C) {
    let best = C[0], bestScore = Infinity;
    for (const g of C) {
      const counts = partitions(g, C);
      let s = 0;
      for (const c of counts) s += (c / C.length) * Math.log2(c);
      if (s < bestScore) { bestScore = s; best = g; }
    }
    return best;
  },
  shannon(C) {
    let best = C[0], bestScore = -Infinity;
    for (const g of C) {
      const counts = partitions(g, C);
      const n = C.length - 1;
      let h = 0;
      for (const c of counts) { const p = c / n; h -= p * Math.log2(p); }
      if (h > bestScore) { bestScore = h; best = g; }
    }
    return best;
  },
};

function play(policy, target) {
  let C = [...universe];
  for (let turn = 1; turn <= MAX; turn++) {
    const g = policies[policy](C);
    if (!g) return { won: false, guesses: turn - 1 };
    if (g.id === target.id) return { won: true, guesses: turn };
    const fb = Brain.feedbackFor(g, target);
    const cs = Brain.constraintsFrom(fb);
    C = C.filter((p) => p.id !== g.id && Brain.matches(p, cs));
    if (!C.length) return { won: false, guesses: turn };
  }
  return { won: false, guesses: MAX };
}

const targets = Array.from({ length: TARGETS }, () => universe[Math.floor(rnd() * universe.length)]);
const rows = [];
for (const name of Object.keys(policies)) {
  seed = 0x9e3779b9;
  let wins = 0, total = 0, within3 = 0, within5 = 0;
  const dist = Array(9).fill(0);
  for (const target of targets) {
    const r = play(name, target);
    total += r.guesses; dist[r.guesses] += 1;
    if (r.won) { wins++; if (r.guesses <= 3) within3++; if (r.guesses <= 5) within5++; }
  }
  const row = {
    policy: name,
    winRate: wins / targets.length,
    avgGuesses: total / targets.length,
    within3: within3 / targets.length,
    within5: within5 / targets.length,
    dist,
  };
  rows.push(row);
  console.log(`${name.padEnd(12)} wins ${(row.winRate * 100).toFixed(1)}%  avg ${row.avgGuesses.toFixed(2)}  ≤3 ${(row.within3 * 100).toFixed(0)}%  ≤5 ${(row.within5 * 100).toFixed(0)}%`);
}

const out = { generatedAt: new Date().toISOString(), universe: universe.length, targets: TARGETS, rows };
fs.writeFileSync(path.join(DATA, 'policy-results.json'), JSON.stringify(out, null, 2));
console.log(`\nwrote data/policy-results.json (${universe.length} players, ${TARGETS} targets)`);
