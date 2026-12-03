// Socket.IO multiplayer bot for csgofriberg rooms (create / join / ready / play).
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { io } from 'socket.io-client';
import { BASE, Client } from './lib/http.mjs';
import { Brain } from './brain.mjs';
import { NameBook } from './names.mjs';
import { thinkDelayMs, hardnessFromCandidates } from './lib/human.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (name, ...args) => console.log(`[${name}]`, ...args);


export class RoomBot {
  constructor(name, { verbose = true, client } = {}) {
    this.name = name;
    this.verbose = verbose;
    this.http = client ?? new Client();
    this.socket = null;
    this.room = null;
    this.history = [];
    this.roundId = null;
    this.roundResult = null;
    this.matchOver = null;
    this.roundStarted = null;
    this.guessTimer = null;
    this.stop = false;
    this.brain = new Brain();
    this.names = new NameBook({
      client: this.http,
      storePath: path.resolve(import.meta.dirname, `../data/names-${name.replace(/[^a-z0-9_-]/gi, '_')}.json`),
    });
    this.speed = 0.85 + Math.random() * 0.45; // each bot has its own tempo
  }

  async connect({ username, password } = {}) {
    await this.http.pow();
    if (username && password) {
      this.user = await this.http.login(username, password);
      log(this.name, 'logged in as', this.user?.user?.username ?? username);
    } else if (!this.http.authenticated) {
      await this.http.guestSession();
    } else {
      this.user = await this.http.api('/auth/me');
      log(this.name, 'reused session', String(this.user?.text ?? '').slice(0, 80));
    }
    this.socket = io(BASE, {
      transports: ['websocket', 'polling'],
      extraHeaders: { cookie: this.http.cookieHeader(), origin: BASE, referer: BASE + '/' },
      auth: { authenticated: this.http.authenticated },
      reconnection: true,
      reconnectionDelay: 2000,
      reconnectionDelayMax: 15000,
      reconnectionAttempts: Infinity,
      timeout: 15000,
    });
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('socket connect timeout')), 15000);
      this.socket.once('connect', () => { clearTimeout(t); resolve(); });
      this.socket.once('connect_error', (err) => { clearTimeout(t); reject(new Error('connect_error: ' + err.message)); });
    });
    if (process.env.DEBUG_SOCKET) {
      this.socket.onAny((event, ...args) => log(this.name, 'EVENT', event, JSON.stringify(args).slice(0, 300)));
    }
    this.socket.on('identity:self', (payload) => {
      this.identity = payload;
      this.selfKey = payload?.key ?? this.selfKey;
      if (this.verbose) log(this.name, 'identity', JSON.stringify(payload));
    });
    this.socket.on('room:patch', (patch) => {
      if (patch.room) this.room = patch.room;
      if (patch.status) this.roomStatus = patch.status;
    });
    this.socket.on('room:error', (payload) => log(this.name, 'room:error', JSON.stringify(payload)));
    this.socket.on('match:found', (payload) => {
      this.room = payload.room;
      this.roomId = payload.room?.id;
      if (this.verbose) log(this.name, 'match found, room', this.roomId);
      void this.ready(true).catch((err) => log(this.name, 'auto-ready failed', err.message));
    });
    this.socket.on('round:start', (payload) => {
      this.room = payload.room;
      this.roundId = payload.room.round;
      this.history = [];
      this.excluded = new Set();
      this.roundResult = null;
      this.roundStarted = Date.now();
      if (this.verbose) log(this.name, `round ${this.roundId} start (${payload.room.roundDurationMs} ms)`);
      this.scheduleGuess(thinkDelayMs({ phase: 'first', candidates: 12, speed: this.speed }));
    });
    this.socket.on('game:guess:applied', (payload) => {
      const fb = payload.feedback;
      // visible feedback keeps values; redacted (hidden) one only keeps levels
      if (!fb || fb.hidden || !fb.attributes?.nationality?.value || payload.roundId !== this.roundId) return;
      if (payload.key && this.selfKey && payload.key !== this.selfKey) return;
      this.history.push(fb);
      this.brain.learnFromFeedback(fb);
      this.brain.flush();
    });
    this.socket.on('round:over', (payload) => {
      this.room = payload.room;
      this.roundResult = payload.room.roundResult;
      this.brain.learnAnswer(payload.room.roundResult?.answer);
      this.brain.flush();
      this.names.flush();
      this.clearTimer();
      if (this.verbose) log(this.name, 'round over', JSON.stringify(this.roundResult));
    });
    this.socket.on('match:over', (payload) => {
      this.room = payload.room;
      this.matchOver = payload.room.matchResult;
      this.clearTimer();
      if (this.verbose) log(this.name, 'match over', JSON.stringify(this.matchOver));
    });
    return this;
  }

  clearTimer() {
    if (this.guessTimer) { clearTimeout(this.guessTimer); this.guessTimer = null; }
  }

  scheduleGuess(delay) {
    this.clearTimer();
    if (this.stop) return;
    this.guessTimer = setTimeout(() => { this.guessTimer = null; void this.playGuess(); }, delay);
  }

  emit(event, payload, timeout = 12000) {
    return new Promise((resolve) => {
      const t = setTimeout(() => resolve({ code: 'TIMEOUT' }), timeout);
      this.socket.emit(event, payload, (res) => { clearTimeout(t); resolve(res ?? {}); });
    });
  }

  async createRoom({
    dbType = 'beginner', boType = 1, totalRounds = 1, maxPlayers = 2,
    gameMode = 'classic', verifiedOnly = false, anonymous = false,
  } = {}) {
    const res = await this.emit('room:create', {
      dbType, gameMode, boType, totalRounds, maxPlayers,
      allowSpectators: false, verifiedOnly, anonymous,
    });
    if (res.code) throw new Error('room:create -> ' + res.code);
    this.room = res.room;
    this.roomId = res.room.id;
    this.selfKey = this.socket.id ? undefined : undefined;
    log(this.name, 'room created', this.roomId);
    return this.room;
  }

  async joinRoom(roomId, { spectate = false } = {}) {
    const res = await this.emit('room:join', { roomId, spectate });
    if (res.code) throw new Error('room:join -> ' + res.code + ' ' + JSON.stringify(res.occupied ?? ''));
    this.room = res.room;
    this.roomId = res.room.id;
    log(this.name, 'joined', this.roomId);
    return res;
  }

  async ready(ready = true) {
    const res = await this.emit('room:ready', { ready });
    if (res.code) throw new Error('room:ready -> ' + res.code);
    return res;
  }

  async leaveRoom() {
    if (!this.roomId) return;
    const res = await this.emit('room:leave', {});
    this.roomId = null;
    this.room = null;
    return res;
  }

  async queue(dbType = 'beginner', anonymous = false) {
    this.matchOver = null;
    this.roundId = null;
    this.history = [];
    const res = await this.emit('match:start', { dbType, anonymous });
    if (res.code) throw new Error('match:start -> ' + res.code);
    log(this.name, 'queued', res.queued ? '(waiting)' : '(matched)');
    return res;
  }

  async startMatch() {
    const res = await this.emit('game:start', {});
    if (res.code) throw new Error('game:start -> ' + res.code);
    return res;
  }

  async playGuess() {
    if (!this.roundId || this.matchOver) return;
    this.excluded = this.excluded ?? new Set();
    const alive = this.brain.candidatesFrom(this.history, this.excluded).length;
    let pick = this.brain.nextGuess({ history: this.history, excluded: this.excluded });
    if (!pick) {
      const fresh = await this.names.nextUnknown({ excludeIds: this.excluded, learned: this.brain.players });
      if (fresh) pick = { player: fresh, reason: 'explore' };
      else {
        const spare = Object.values(this.brain.players).filter((p) => Brain.isComplete(p) && !this.excluded.has(p.id));
        if (!spare.length) return;
        pick = { player: spare[Math.floor(Math.random() * spare.length)], reason: 'fallback' };
      }
    }
    const player = pick.player;
    const reason = pick.reason;
    this.excluded.add(player.id);
    if (process.env.DEBUG_SOCKET) log(this.name, `hist=${this.history.length} learned=${this.brain.learnedCount} pick=${player.nickname} [${reason}]`);
    const res = await this.emit('game:guess', { playerId: player.id, roundId: this.roundId, eventId: randomUUID() });
    if (res.code === 'GUESS_COOLDOWN') {
      this.scheduleGuess(Math.max(this.room?.guessIntervalMs ?? 1000, 1000) + 150 + Math.random() * 400);
      return;
    }
    if (res.code) {
      if (this.verbose && res.code !== 'RATE_LIMITED') log(this.name, 'guess rejected', res.code, res.reason ?? '');
      this.scheduleGuess(1200 + Math.random() * 1200);
      return;
    }
    if (res.room) this.room = res.room;
    if (this.verbose) log(this.name, `guessed ${player.nickname}`);
    // next guess once feedback lands, respecting the configured interval
    const floor = Math.max(this.room?.guessIntervalMs ?? 1000, 1000) + 120;
    const think = thinkDelayMs({ candidates: alive, hardness: hardnessFromCandidates(alive), speed: this.speed });
    this.scheduleGuess(Math.max(floor, think));
  }

  close() {
    this.stop = true;
    this.clearTimer();
    this.socket?.close();
  }
}
