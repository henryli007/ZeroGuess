// Solo training loop: a cold start with no names, no attributes, no player count.
// Names are surfaced one autocomplete prefix at a time; attributes come from
// feedback. Every guess is chosen by expected information gain.
import fs from 'node:fs';
import path from 'node:path';
import { Client } from './lib/http.mjs';
import { Brain, describeGuess } from './brain.mjs';
import { NameBook } from './names.mjs';
import { thinkDelayMs, typingDelayMs, hardnessFromCandidates, sleep as nap } from './lib/human.mjs';

const DATA = path.resolve(import.meta.dirname, '../data');
const mode = process.argv[2] || 'beginner';
const wantGames = Number(process.argv[3] || 10);
const LOG = path.join(DATA, 'training-log.jsonl');
const LEARNED = process.env.LEARNED_STORE || path.join(DATA, 'learned.json');
const NAMES = process.env.NAMES_STORE || path.join(DATA, 'names.json');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const client = new Client();
await client.pow();
await client.guestSession();

const brain = new Brain({ storePath: LEARNED });
const names = new NameBook({ client, storePath: NAMES });
console.log(`mode=${mode} known names=${names.knownCount} learned players=${brain.learnedCount}`);

async function call(pathname, body, { minGap = 2100 } = {}) {
  const started = Date.now();
  let res = await client.api(pathname, { method: 'POST', body });
  if (res.status === 429) {
    await sleep(2000);
    res = await client.api(pathname, { method: 'POST', body });
  }
  const wait = minGap - (Date.now() - started);
  if (wait > 0) await sleep(wait);
  return res;
}

const results = [];
for (let g = 1; g <= wantGames; g++) {
  await sleep(6300); // /api/game/start: 10 per minute
  let started;
  try {
    started = await call('/game/start', { mode, variant: 'classic' }, { minGap: 0 });
  } catch (err) {
    console.error('start network error:', err.message);
    continue;
  }
  if (started.status !== 200) {
    console.error('start failed', started.status, started.text);
    continue;
  }
  const { gameId } = started.json;
  await nap(thinkDelayMs({ phase: 'first', candidates: 20 }));
  const history = [];
  const excluded = new Set();
  let status = 'playing';
  let answer;

  while (status === 'playing' && history.length < 8) {
    const alive = brain.candidatesFrom(history, excluded).length;
    let pick = brain.nextGuess({ history, excluded });
    if (!pick) {
      const fresh = await names.nextUnknown({ excludeIds: excluded, learned: brain.players });
      if (fresh) pick = { player: fresh, reason: 'explore' };
      else {
        const spare = Object.values(brain.players).filter((p) => Brain.isComplete(p) && !excluded.has(p.id));
        if (!spare.length) break;
        pick = { player: spare[Math.floor(Math.random() * spare.length)], reason: 'fallback' };
      }
    }
    const player = pick.player;
    excluded.add(player.id);
    await nap(thinkDelayMs({ candidates: alive, hardness: hardnessFromCandidates(alive) }) + typingDelayMs(player.nickname));

    let res;
    try {
      res = await call(`/game/${gameId}/guess`, { playerId: player.id });
    } catch (err) {
      console.error('guess network error:', err.message);
      continue;
    }
    if (res.status !== 200) {
      console.warn('guess failed', res.status, res.text);
      if (res.json?.code === 'ALREADY_GUESSED') continue;
      break;
    }
    const { feedback } = res.json;
    status = res.json.status;
    answer = res.json.answer;
    history.push(feedback);
    brain.learnFromFeedback(feedback);
    if (process.env.VERBOSE) {
      console.log(`  #${history.length} ${describeGuess(feedback)} [${pick.reason}] -> ${feedback.correct ? 'HIT' : 'miss'}`);
    }
  }
  if (answer) brain.learnAnswer(answer);
  const won = status === 'won';
  brain.recordGame(won, history.length);

  results.push({ game: g, won, guesses: history.length, learned: brain.learnedCount });
  brain.flush();
  names.flush();
  fs.appendFileSync(LOG, JSON.stringify({ ts: new Date().toISOString(), mode, ...results.at(-1) }) + '\n');
  console.log(`game ${g}/${wantGames}: ${won ? 'won' : 'lost'} in ${history.length} guesses | learned ${brain.learnedCount} names ${names.knownCount}${answer ? ` | answer ${answer.nickname}` : ''}`);
}

const wins = results.filter((r) => r.won).length;
const half = Math.ceil(results.length / 2);
const rate = (arr) => (arr.length ? Math.round((arr.filter((r) => r.won).length / arr.length) * 100) : 0);
console.log(`\nsummary: ${wins}/${results.length} wins (${Math.round((wins / results.length) * 100)}%)`);
console.log(`  first half ${rate(results.slice(0, half))}% | second half ${rate(results.slice(half))}%`);
console.log(`  learned ${brain.learnedCount} players, surfaced ${names.knownCount} names via ${names.queriedPrefixes} prefixes`);