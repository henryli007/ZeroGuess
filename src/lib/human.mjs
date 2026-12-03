// Human-like pacing. A bot that answers eight guesses in 800ms is obviously a bot;
// real players read the board, hesitate, and occasionally stare at nothing.
const rng = Math.random;

/** 0 (trivial) .. 1 (very hard), from how many candidates are still alive. */
export function hardnessFromCandidates(count) {
  if (!Number.isFinite(count) || count <= 1) return 0.1;
  return Math.min(1, Math.log10(count + 1) / 2.6);
}

/**
 * Thinking time before a guess.
 * @param {{candidates?:number, hardness?:number, speed?:number, phase?:'first'|'guess'|'question'}} opts
 */
export function thinkDelayMs({ candidates = 8, hardness, speed = 1, phase = 'guess' } = {}) {
  const h = hardness ?? hardnessFromCandidates(candidates);
  // reading the board / recalling players: 1.1s - 2.9s
  let ms = 1100 + rng() * 1800;
  // the harder it is, the longer the stare
  ms += h * (700 + rng() * 2400);
  // every so often a longer pause ("hmm, who was on that team in 2019?")
  if (rng() < 0.14) ms += 2000 + rng() * 4500;
  // starting a round: a bit of reading time
  if (phase === 'first') ms += 600 + rng() * 1200;
  // slower/faster players
  ms *= speed;
  return Math.max(1100, Math.round(ms));
}

/** How long it takes to "type" a name and hit enter. */
export function typingDelayMs(nickname = '') {
  const len = Math.max(3, nickname.length);
  return Math.round(len * (55 + rng() * 45) + rng() * 600);
}

/** Small pause after a round ends before queueing again. */
export function betweenRoundsMs() {
  return Math.round(1800 + rng() * 3500);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
