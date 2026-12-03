// Turtle-soup (海龟汤) bot: spends a 24-attempt budget on attribute questions,
// narrows the answer, then guesses from learned players.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Client } from './lib/http.mjs';
import { Brain } from './brain.mjs';
import { thinkDelayMs, typingDelayMs, sleep } from './lib/human.mjs';

const DATA = path.resolve(import.meta.dirname, '../data');
const mode = process.argv[2] || 'beginner';
const wantGames = Number(process.argv[3] || 1);
const CLOSE = { age: 3, majorChampionships: 1, majorAppearances: 1 };
const RANGE = { age: [15, 45], majorChampionships: [0, 10], majorAppearances: [0, 40] };

const client = new Client();
await client.pow();
await client.guestSession();
const brain = new Brain();
console.log(`mode=${mode} variant=turtle-soup learned=${brain.learnedCount}`);

const post = (p, body) => client.api(p, { method: 'POST', body });
const eq = (field, value) => ({ op: 'eq', field, value });
const neq = (field, value) => ({ op: 'neq', field, value });
const gte = (field, value) => ({ op: 'gte', field, value });
const lte = (field, value) => ({ op: 'lte', field, value });

function predicatesFor(event, regionOf) {
  const { field, value, level, hint } = event;
  const cs = [];
  if (field === 'team') {
    if (level === 'correct') cs.push(eq('team', value));
    else cs.push(neq('team', value));
  } else if (field === 'nationality') {
    if (level === 'correct') cs.push(eq('nationality', value));
    else {
      cs.push(neq('nationality', value));
      const region = regionOf.get(value);
      if (region) cs.push(level === 'close' ? eq('region', region) : neq('region', region));
    }
  } else if (field === 'role' || field === 'isActive') {
    cs.push(level === 'correct' ? eq(field, value) : neq(field, value));
  } else {
    const v = Number(value);
    const range = CLOSE[field];
    if (level === 'correct') cs.push(eq(field, v));
    else if (level === 'close') { cs.push(gte(field, v - range)); cs.push(lte(field, v + range)); cs.push(neq(field, v)); }
    else if (hint === 'higher') cs.push(gte(field, v + range + 1));
    else if (hint === 'lower') cs.push(lte(field, v - range - 1));
  }
  return cs;
}

function narrow(range, event) {
  const [lo, hi] = range;
  const v = Number(event.value);
  const r = CLOSE[event.field];
  if (event.level === 'correct') return [v, v];
  if (event.level === 'close') return [Math.max(lo, v - r), Math.min(hi, v + r)];
  if (event.hint === 'higher') return [Math.max(lo, v + r + 1), hi];
  if (event.hint === 'lower') return [lo, Math.min(hi, v - r - 1)];
  return range;
}

const asked = new Set();
const key = (f, v) => `${f}:${v}`;

function candidatesFor(preds, excluded) {
  return Object.values(brain.players).filter((p) => !excluded.has(p.id) && Brain.matches(p, preds));
}

function nextQuestion(ranges, roleAsked, activeAsked, cands, excluded) {
  for (const field of ['age', 'majorAppearances', 'majorChampionships']) {
    const [lo, hi] = ranges[field];
    if (hi - lo <= 2 * CLOSE[field]) continue;
    const mid = Math.floor((lo + hi) / 2);
    if (!asked.has(key(field, mid))) return { field, value: mid };
  }
  if (!activeAsked) return { field: 'isActive', value: true };
  if (roleAsked.size < 2) {
    for (const role of ['AWPer', 'Rifler']) {
      if (!roleAsked.has(role) && !asked.has(key('role', role))) return { field: 'role', value: role };
    }
  }
  // ask about the teams/nationalities of the remaining candidates, they split fastest
  for (const c of cands) {
    if (c.team && !asked.has(key('team', c.team))) return { field: 'team', value: c.team };
  }
  for (const c of cands) {
    if (c.nationality && !asked.has(key('nationality', c.nationality))) return { field: 'nationality', value: c.nationality };
  }
  // No candidates left: ask about the most common teams/nationalities among every
  // player seen so far. A hit rebuilds the candidate set instead of giving up.
  const teams = new Map();
  const nations = new Map();
  for (const p of Object.values(brain.players)) {
    if (p.team) teams.set(p.team, (teams.get(p.team) ?? 0) + 1);
    if (p.nationality) nations.set(p.nationality, (nations.get(p.nationality) ?? 0) + 1);
  }
  for (const [team] of [...teams].sort((a, b) => b[1] - a[1])) {
    if (!asked.has(key('team', team))) return { field: 'team', value: team };
  }
  for (const [nation] of [...nations].sort((a, b) => b[1] - a[1])) {
    if (!asked.has(key('nationality', nation))) return { field: 'nationality', value: nation };
  }
  return null;
}

for (let g = 1; g <= wantGames; g++) {
  await sleep(6300);
  const started = await post('/game/start', { mode, variant: 'turtle-soup' });
  if (started.status !== 200) { console.error('start failed', started.status, started.text); break; }
  let view = started.json;
  const options = await client.api(`/game/${view.gameId}/question-options`);
  const regionOf = new Map((options.json?.countries ?? []).map((c) => [c.nationality, c.region]));
  const teams = options.json?.teams ?? [];

  const preds = [];
  const excluded = new Set();
  const roles = new Set();
  let activeAsked = false;
  const ranges = JSON.parse(JSON.stringify(RANGE));
  let status = view.status;
  let version = view.version;
  let attempt = 0;

  console.log(`\n[soup ${g}] id=${view.gameId} teams=${teams.length} countries=${regionOf.size}`);
  while (status === 'playing' && attempt < 24) {
    const cands = candidatesFor(preds, excluded);
    const remaining = 24 - attempt;
    const guessNow = cands.length === 1 || (cands.length > 1 && remaining <= 3);
    const q = guessNow ? null : nextQuestion(ranges, roles, activeAsked, cands, excluded);

    if (guessNow || !q) {
      const pick = cands[0] ?? { id: null, nickname: null };
      if (!pick.id) {
        const res = await post(`/game/${view.gameId}/giveup`, { requestId: randomUUID(), version });
        status = res.json?.status ?? 'lost';
        view = res.json ?? view;
        break;
      }
      await sleep(thinkDelayMs({ candidates: cands.length }) + typingDelayMs(pick.nickname ?? ''));
      const res = await post(`/game/${view.gameId}/guess`, { playerId: pick.id });
      attempt += 1;
      const ev = res.json?.event;
      if (ev) console.log(`  guess ${pick.nickname} -> ${ev.correct ? 'HIT' : 'miss'}`);
      status = res.json?.status ?? status;
      version = res.json?.version ?? version;
      if (status !== 'playing') view = res.json;
      if (status === 'playing') excluded.add(pick.id);
      continue;
    }

    await sleep(thinkDelayMs({ candidates: cands.length, phase: 'question' }));
    const res = await post(`/game/${view.gameId}/question`, { field: q.field, value: q.value, requestId: randomUUID(), version });
    if (res.status !== 200) { console.error('  question failed', res.status, res.text); break; }
    const ev = res.json.event;
    attempt += 1;
    version = res.json.version;
    status = res.json.status;
    asked.add(key(q.field, String(q.value)));
    if (CLOSE[q.field]) ranges[q.field] = narrow(ranges[q.field], ev);
    if (q.field === 'role') roles.add(q.value);
    if (q.field === 'isActive') activeAsked = true;
    preds.push(...predicatesFor(ev, regionOf));
    console.log(`  ask ${q.field}=${q.value} -> ${ev.level}${ev.hint ? ` (${ev.hint})` : ''}`);
  }

  if (status === 'playing') {
    const res = await post(`/game/${view.gameId}/giveup`, { requestId: randomUUID(), version });
    status = res.json?.status ?? 'lost';
  }
  const answer = view.answer ?? started.json.answer;
  if (answer) { brain.learnAnswerFull(answer); brain.flush(); }
  brain.recordGame(status === 'won', attempt);
  console.log(`  result: ${status}${answer ? ` | answer ${answer.nickname}` : ''} | learned ${brain.learnedCount}`);
}
