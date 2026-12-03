// Offline policy benchmark. Replays rounds with the real feedback rules and no
// network, comparing the legacy heuristic with the expected-remaining picker.
//
// Cold-start experiment: the target is drawn from the whole known universe, while
// the bot only has attributes for a prefix of it. Unknown players cost guesses to
// discover, so the curve falls as prior knowledge grows. This mirrors real play.
import fs from 'node:fs';
import path from 'node:path';
import { Brain, setExploreCoverage } from './brain.mjs';

const DATA = path.resolve(import.meta.dirname, '../data');
const targetsPerPoint = Number(process.argv[2] || 120);
const exploreCoverage = process.argv[3] === undefined ? null : Number(process.argv[3]);
if (exploreCoverage !== null) setExploreCoverage(exploreCoverage);
const MAX_GUESSES = 8;

const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};

const stored = readJson(path.join(DATA, 'learned.json'), { players: {} });
const universe = Object.values(stored.players ?? {}).filter(Brain.isComplete);
if (universe.length < 100) {
  console.error(`need at least 100 complete players, have ${universe.length}`);
  process.exit(1);
}
const byId = new Map(universe.map((p) => [p.id, p]));

function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(0x5eed);

function shuffled(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function game(policy, prior, target) {
  const known = new Map(prior.map((p) => [p.id, p]));
  const brain = new Brain({ storePath: path.join(DATA, 'nonexistent-eval.json') });
  brain.players = Object.fromEntries(known);
  const history = [];
  const excluded = new Set();
  for (let turn = 1; turn <= MAX_GUESSES; turn++) {
    let pick = policy === 'legacy'
      ? brain.legacyGuess({ history, excluded })
      : brain.nextGuess({ history, excluded, population: universe.length, remaining: MAX_GUESSES - turn + 1 });
    if (!pick) {
      const fresh = universe.filter((p) => !known.has(p.id) && !excluded.has(p.id));
      if (!fresh.length) return { won: false, guesses: turn - 1 };
      const p = fresh[Math.floor(rand() * fresh.length)];
      known.set(p.id, p);
      brain.players[p.id] = p;
      pick = { player: p, reason: 'explore' };
    }
    const guess = pick.player;
    excluded.add(guess.id);
    if (guess.id === target.id) return { won: true, guesses: turn };
    history.push(Brain.feedbackFor(guess, target));
  }
  return { won: false, guesses: MAX_GUESSES };
}

const targets = Array.from({ length: targetsPerPoint }, () => universe[Math.floor(rand() * universe.length)]);
const sizes = [0, 25, 50, 100, 200, 300, 400, 500, universe.length].filter((v, i, a) => a.indexOf(v) === i && v <= universe.length);
const priorOrder = shuffled(universe);

const rows = [];
for (const size of sizes) {
  const prior = priorOrder.slice(0, size);
  const run = (policy) => {
    let wins = 0; let guesses = 0; let wonGuesses = 0;
    for (const target of targets) {
      const r = game(policy, prior, target);
      guesses += r.guesses;
      if (r.won) { wins += 1; wonGuesses += r.guesses; }
    }
    return {
      winRate: wins / targets.length,
      avgGuesses: guesses / targets.length,
      avgWinningGuesses: wins ? wonGuesses / wins : 0,
    };
  };
  const legacy = run('legacy');
  const ig = run('ig');
  rows.push({ known: size, legacy, ig });
  console.log(`known=${String(size).padStart(3)}  legacy ${legacy.avgGuesses.toFixed(2)} (${(legacy.winRate * 100).toFixed(1)}%)` +
    `   info-gain ${ig.avgGuesses.toFixed(2)} (${(ig.winRate * 100).toFixed(1)}%)`);
}

const out = {
  generatedAt: new Date().toISOString(),
  targetsPerPoint,
  universe: universe.length,
  exploreCoverage: exploreCoverage ?? null,
  rows,
};
fs.writeFileSync(path.join(DATA, 'sim-results.json'), JSON.stringify(out, null, 2));
console.log(`\nwrote data/sim-results.json (${universe.length} complete players, ${targetsPerPoint} targets per point)`);