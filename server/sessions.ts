// Sessions: the server holds the only full GameState and sends each socket the view its audience may see.
// Shape follows Yappy and Muddle: one clock per session, hashed reconnect tokens, SQLite rows.
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { Server, Socket } from 'socket.io';
import { verifiedSub } from './club.ts';
import { type Config, DEFAULT_CONFIG, INKS, type Shape } from '../shared/config.ts';
import { type GameState, type Rand, RuleError, advance, apply, host, newGame, privateView, publicView, removePlayer, scores, startProblem } from '../shared/engine.ts';
import {
  type Ack, type HistoryEntry, type StateMsg, ActMsg, ClaimMsg, ConfigMsg, ConfigSchema, CreateMsg, DecideMsg, EVENTS, HostMsg, HostResumeMsg,
  JoinMsg, KickMsg, LookMsg, MoveMsg, ResumeMsg, TeamMsg, WatchMsg,
} from '../shared/protocol.ts';

/** `sub` is the Club account that took the seat, only when the server verified it (signed cookie). */
interface Seat { id: string; name: string; ink: number; shape: Shape; team: number; tokenHash: string; sockets: Set<string>; sub?: string }

interface Session {
  code: string;
  hostHash: string;
  config: Config;
  seats: Seat[];
  game: GameState | null;
  history: HistoryEntry[];
  touched: number;
  hosts: Set<string>;
  tvs: Set<string>;
  timer?: NodeJS.Timeout;
}

type Bound = { code: string; kind: 'host' | 'tv' | 'player'; id?: string; host: boolean };

const SESSION_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_SESSIONS = 2000;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I, O, 0 or 1: they read alike on a TV

const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const same = (hex: string, token: string) => hex.length === 64 && timingSafeEqual(Buffer.from(hex, 'hex'), Buffer.from(digest(token), 'hex'));
const newToken = () => randomBytes(24).toString('base64url');
export const cryptoRand: Rand = () => randomInt(2 ** 32) / 2 ** 32;

/** Wrap a socket's handlers: token-bucket rate limit, schema check, and a guaranteed ack. */
export function guard(socket: Socket) {
  const bucket: { tokens: number; last: number } = (socket.data.bucket ??= { tokens: 20, last: Date.now() });
  const limited = () => {
    const now = Date.now();
    bucket.tokens = Math.min(20, bucket.tokens + ((now - bucket.last) / 1000) * 10);
    bucket.last = now;
    if (bucket.tokens < 1) return true;
    bucket.tokens--;
    return false;
  };
  return function on(event: string, schema: { safeParse: (v: unknown) => { success: boolean; data?: unknown } } | null, handle: (msg: any, ack: Ack<any>) => void) {
    socket.on(event, (raw: unknown, ack: unknown) => {
      if (typeof raw === 'function' && ack === undefined) [raw, ack] = [undefined, raw];
      if (raw === null) raw = undefined;
      const reply: Ack<any> = typeof ack === 'function' ? (ack as Ack<any>) : () => {};
      if (limited()) return reply({ ok: false, error: 'Slow down a little.' });
      const parsed = schema ? schema.safeParse(raw) : { success: true, data: raw };
      if (!parsed.success) return reply({ ok: false, error: 'That request was malformed.' });
      try {
        handle(parsed.data, reply);
      } catch (e) {
        if (!(e instanceof RuleError)) console.error(e);
        reply({ ok: false, error: e instanceof RuleError ? e.message : 'Something went wrong.' });
      }
    });
  };
}

/** Behind cloudflared and Caddy every socket arrives from loopback; only then is Cloudflare's header trusted. */
export function clientAddress(handshake: { address: string; headers: Record<string, string | string[] | undefined> }): string {
  const peer = handshake.address;
  const cf = handshake.headers['cf-connecting-ip'];
  const viaProxy = peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1';
  return viaProxy && typeof cf === 'string' && cf ? cf : peer;
}

/** The key limits count against. IPv6 gives every household a whole /64, so per-address limits key on the /64. */
export function netKey(ip: string): string {
  ip = ip.split('%')[0].replace(/^::ffff:(?=\d+\.)/i, '');
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const full = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return `${full.slice(0, 4).map((x) => parseInt(x || '0', 16).toString(16)).join(':')}::/64`;
}

/** Same-site pages only: another site must not open game sockets in a visitor's browser. */
export function originAllowed(headers: Record<string, string | string[] | undefined>): boolean {
  const origin = headers.origin;
  if (typeof origin !== 'string') return true;
  try { return new URL(origin).host === headers.host; } catch { return false; }
}

export function windowLimit(max: number, ms: number, cap = 10_000) {
  const hits = new Map<string, number[]>();
  return (key: string) => {
    const now = Date.now();
    const list = (hits.get(key) ?? []).filter((t) => now - t < ms);
    list.push(now);
    hits.set(key, list);
    if (hits.size > cap) {
      // Drop quiet keys first; wipe every count only when the flood is all live keys.
      for (const [k, l] of hits) if (now - l[l.length - 1] >= ms) hits.delete(k);
      if (hits.size > cap) hits.clear(); // memory ceiling under a flood
    }
    return list.length > max;
  };
}

function openStore(file: string) {
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE IF NOT EXISTS sessions (code TEXT PRIMARY KEY, body TEXT NOT NULL, touched INTEGER NOT NULL)');
  const put = db.prepare('INSERT INTO sessions (code, body, touched) VALUES (?, ?, ?) ON CONFLICT(code) DO UPDATE SET body = excluded.body, touched = excluded.touched');
  const del = db.prepare('DELETE FROM sessions WHERE code = ?');
  return {
    save(s: Session) {
      const { hosts: _h, tvs: _t, timer: _x, seats, ...rest } = s;
      put.run(s.code, JSON.stringify({ ...rest, seats: seats.map(({ sockets: _s, ...seat }) => seat) }), s.touched);
    },
    remove: (code: string) => { del.run(code); },
    load(): Session[] {
      const rows = db.prepare('SELECT body FROM sessions WHERE touched > ?').all(Date.now() - SESSION_TTL_MS) as { body: string }[];
      return rows.flatMap((r) => {
        try {
          const b = JSON.parse(r.body);
          return [{ ...b, seats: b.seats.map((x: Omit<Seat, 'sockets'>) => ({ ...x, sockets: new Set() })), hosts: new Set(), tvs: new Set() } as Session];
        } catch { return []; }
      });
    },
    close: () => db.close(),
  };
}

const smallestTeam = (s: Session) => {
  const n = s.config.teams.map((_, t) => s.seats.filter((x) => x.team === t).length);
  return n.indexOf(Math.min(...n));
};
/** The asked-for ink if nobody has it, else the first free one: two players never share a marker colour. */
const freeInk = (s: Session, want: number, self?: Seat) =>
  s.seats.some((x) => x !== self && x.ink === want) ? INKS.findIndex((_, k) => !s.seats.some((x) => x !== self && x.ink === k)) : want;

export interface Options { store?: string; rand?: Rand; perIp?: number; askMs?: number }

export function attach(io: Server, { store = ':memory:', rand = cryptoRand, perIp: perIpMax = 40, askMs = 2 * 60 * 1000 }: Options = {}) {
  const sessions = new Map<string, Session>();
  const bound = new Map<string, Bound>();
  const db = openStore(store);
  const dirty = new Set<string>();
  // Name claims from a new device wait here for the host: at most one per seat, never persisted.
  const asks = new Map<Seat, { s: Session; socket: string; timer: NodeJS.Timeout }>();

  const flush = () => {
    for (const code of dirty) { const s = sessions.get(code); if (s) db.save(s); }
    dirty.clear();
  };
  const flusher = setInterval(flush, 1000);
  flusher.unref();

  function newCode() {
    for (;;) {
      const code = Array.from({ length: 4 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('');
      if (!sessions.has(code)) return code;
    }
  }

  function stateFor(s: Session, b: Bound): StateMsg {
    const msg: StateMsg = {
      now: Date.now(), code: s.code, audience: b.kind, host: b.host, config: s.config, history: s.history,
      players: s.seats.map((x) => ({ id: x.id, name: x.name, ink: x.ink, shape: x.shape, team: x.team, online: x.sockets.size > 0 })),
      game: s.game ? publicView(s.game) : null,
    };
    // The secret card goes to the clue-giver's own sockets and nowhere else, host included.
    if (b.kind === 'player' && b.id) msg.you = { id: b.id, secret: s.game && b.id in s.game.team ? privateView(s.game, b.id) : null };
    if (b.host) msg.asks = s.seats.filter((x) => asks.has(x)).map((x) => ({ id: x.id, name: x.name }));
    return msg;
  }

  function broadcast(s: Session) {
    s.touched = Date.now();
    dirty.add(s.code);
    const sockets = [...s.tvs, ...s.hosts, ...s.seats.flatMap((x) => [...x.sockets])];
    for (const id of sockets) { const b = bound.get(id); if (b) io.to(id).emit(EVENTS.state, stateFor(s, b)); }
  }

  function record(s: Session) {
    const g = s.game!;
    const sc = scores(g);
    const name = (id: string) => s.seats.find((x) => x.id === id)?.name ?? '?';
    const standings = (g.config.mode === 'solo'
      ? g.players.map((p) => ({ name: name(p), score: sc[p] ?? 0 }))
      : g.config.teams.map((t, k) => ({ name: t.name, score: sc[`t${k}`] ?? 0 }))).sort((a, b) => b.score - a.score);
    const top = standings[0]?.score ?? 0;
    const winners = standings.filter((t) => t.score === top).map((t) => t.name);
    s.history = [{ at: g.finishedAt!, mode: g.config.mode, standings, winner: winners.length > 1 ? `Shared: ${winners.join(' & ')}` : winners[0] ?? '' }, ...s.history].slice(0, 10);
  }

  function commit(s: Session, next: GameState) {
    const finishing = next.phase === 'over' && s.game?.phase !== 'over';
    s.game = next;
    if (finishing) record(s);
  }

  /** Step the clock as far as it is due, then set a timer for the next deadline. The timer is the only game clock. */
  function tick(s: Session) {
    clearTimeout(s.timer);
    if (!s.game) return;
    let changed = false;
    for (let k = 0; k < 10; k++) {
      const next = advance(s.game, Date.now(), rand);
      if (next === s.game) break;
      commit(s, next);
      changed = true;
    }
    if (changed) broadcast(s);
    const g = s.game;
    if (g.paused === null && g.endsAt) s.timer = setTimeout(() => tick(s), Math.max(0, g.endsAt - Date.now()) + 5);
  }

  /** Ends a pending name claim and tells the requester no. */
  function refuse(seat: Seat, error: string) {
    const a = asks.get(seat);
    if (!a) return;
    clearTimeout(a.timer);
    asks.delete(seat);
    io.to(a.socket).emit(EVENTS.rejoin, { ok: false, error });
    if (sessions.has(a.s.code)) broadcast(a.s);
  }

  /** A connected socket that holds the host key: the TV/laptop host or a phone that claimed it. */
  const hosted = (s: Session) => [...s.hosts, ...s.seats.flatMap((x) => [...x.sockets])].some((id) => bound.get(id)?.host);

  function release(socket: Socket) {
    const b = bound.get(socket.id);
    if (!b) return;
    bound.delete(socket.id);
    const s = sessions.get(b.code);
    if (!s) return;
    s.hosts.delete(socket.id);
    s.tvs.delete(socket.id);
    s.seats.find((x) => x.id === b.id)?.sockets.delete(socket.id);
    broadcast(s);
  }

  function bind(socket: Socket, s: Session, b: Bound) {
    release(socket);
    bound.set(socket.id, b);
    if (b.kind === 'host') s.hosts.add(socket.id);
    else if (b.kind === 'tv') s.tvs.add(socket.id);
    else {
      const seat = s.seats.find((x) => x.id === b.id)!;
      seat.sockets.add(socket.id);
      refuse(seat, 'That seat is back on its own device.');
    }
    broadcast(s);
  }

  function drop(s: Session, event: string) {
    clearTimeout(s.timer);
    for (const id of [...s.hosts, ...s.tvs, ...s.seats.flatMap((x) => [...x.sockets])]) { io.to(id).emit(event); bound.delete(id); }
    sessions.delete(s.code);
    for (const x of s.seats) refuse(x, 'That room has closed.');
    dirty.delete(s.code);
    db.remove(s.code);
  }

  function begin(s: Session) {
    const team = Object.fromEntries(s.seats.map((x) => [x.id, x.team]));
    const ids = s.seats.map((x) => x.id);
    const problem = startProblem(s.config, team, ids);
    if (problem) throw new RuleError(problem);
    s.game = newGame(s.config, ids, team, rand, Date.now());
  }

  for (const s of db.load()) {
    // Clocks do not run while the server is down: an interrupted reveal comes back paused for the host to resume.
    if (s.game && s.game.endsAt && s.game.paused === null) s.game.paused = Math.max(0, s.game.endsAt - Date.now());
    sessions.set(s.code, s);
  }

  // Only misses are limited: a join or reconnect to a live room never is, so one noisy phone on a shared
  // network cannot lock the rest of the party out.
  const guesses = windowLimit(30, 60_000);
  const creates = windowLimit(10, 10 * 60_000);
  const perIp = new Map<string, number>();

  io.on('connection', (socket) => {
    const ip = netKey(clientAddress(socket.handshake));
    perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
    socket.on('disconnect', () => { const n = (perIp.get(ip) ?? 1) - 1; if (n > 0) perIp.set(ip, n); else perIp.delete(ip); });
    if (perIp.get(ip)! > perIpMax) { socket.disconnect(true); return; }
    const on = guard(socket);
    let created = 0;

    const find = (code: string) => {
      const s = sessions.get(code);
      // Every miss counts against the address, so walking the code space stalls after a few dozen tries.
      if (!s && guesses(ip)) throw new RuleError('Too many wrong codes. Wait a minute.');
      return s ?? null;
    };
    const asHost = () => {
      const b = bound.get(socket.id);
      const s = b?.host ? sessions.get(b.code) : undefined;
      if (!s) throw new RuleError('Only the host can do that.');
      return s;
    };
    const asPlayer = () => {
      const b = bound.get(socket.id);
      const s = b?.kind === 'player' ? sessions.get(b.code) : undefined;
      if (!s || !b?.id) throw new RuleError('Join a game first.');
      return { s, seat: s.seats.find((x) => x.id === b.id)! };
    };
    const lobbyOnly = (s: Session) => { if (s.game && s.game.phase !== 'over') throw new RuleError('That changes between games.'); };

    on(EVENTS.create, CreateMsg, (msg, ack: Ack<{ code: string; token: string }>) => {
      if (++created > 5) throw new RuleError('Too many rooms from this screen. Refresh to start over.');
      // Rooms live for hours, so an unlimited stream of new ones could take every free room.
      if (creates(ip)) throw new RuleError('Too many new rooms from this network. Try again in a few minutes.');
      if (sessions.size >= MAX_SESSIONS) throw new RuleError('Every room is taken right now. Try again in a few minutes.');
      const config = ConfigSchema.parse({ ...DEFAULT_CONFIG, ...msg?.config });
      const token = newToken();
      const s: Session = { code: newCode(), hostHash: digest(token), config, seats: [], game: null, history: [], touched: Date.now(), hosts: new Set(), tvs: new Set() };
      sessions.set(s.code, s);
      ack({ ok: true, code: s.code, token });
      bind(socket, s, { code: s.code, kind: 'host', host: true });
    });

    on(EVENTS.hostResume, HostResumeMsg, ({ code, token }, ack) => {
      const s = find(code);
      if (!s || !same(s.hostHash, token)) throw new RuleError('That room is no longer open.');
      ack({ ok: true });
      bind(socket, s, { code, kind: 'host', host: true });
      tick(s);
    });

    // A phone that holds the host key plays and hosts from the same socket. It still never sees another giver's card.
    on(EVENTS.claim, ClaimMsg, ({ token }, ack) => {
      const b = bound.get(socket.id);
      const s = b && sessions.get(b.code);
      if (!s || !b || b.kind !== 'player' || !same(s.hostHash, token)) throw new RuleError('That host key does not match.');
      b.host = true;
      ack({ ok: true });
      broadcast(s);
      tick(s);
    });

    on(EVENTS.watch, WatchMsg, ({ code }, ack) => {
      const s = find(code);
      if (!s) throw new RuleError(`No room called ${code}.`);
      if (!s.config.spectators) throw new RuleError('This room does not allow a second screen.');
      ack({ ok: true });
      bind(socket, s, { code, kind: 'tv', host: false });
    });

    on(EVENTS.join, JoinMsg, ({ code, name, ink, shape }, ack: Ack<{ token: string; id: string } | { pending: true }>) => {
      const s = find(code);
      if (!s) throw new RuleError(`No room called ${code}.`);
      const mine = s.seats.find((x) => x.name.toLowerCase() === name.toLowerCase());
      if (mine?.sockets.size) throw new RuleError('Someone in this room already uses that name.');
      const token = newToken();
      const sub = verifiedSub(socket.handshake.headers.cookie);
      if (mine && mine.sub && mine.sub === sub) {
        // The same verified Club account takes its offline seat back silently; the old token stops working.
        mine.tokenHash = digest(token);
        ack({ ok: true, token, id: mine.id });
        return bind(socket, s, { code, kind: 'player', id: mine.id, host: false });
      }
      if (mine) {
        // A name alone proves nothing: the host has to let a new device into an offline seat.
        if (asks.has(mine)) throw new RuleError('Someone already asked for that seat. Wait for the host.');
        if (!hosted(s)) throw new RuleError('Nobody is hosting right now, so nobody can let you back in. Use your old device.');
        const old: Seat | undefined = socket.data.asking;
        if (old && asks.get(old)?.socket === socket.id) refuse(old, 'You asked for another seat.');
        const timer = setTimeout(() => refuse(mine, 'Nobody let you back in. Ask the host and try again.'), askMs);
        timer.unref();
        asks.set(mine, { s, socket: socket.id, timer });
        socket.data.asking = mine;
        ack({ ok: true, pending: true });
        return broadcast(s);
      }
      if (s.game && s.game.phase !== 'over') throw new RuleError('That game has already started. Wait for the next one.');
      if (s.seats.length >= s.config.maxPlayers) throw new RuleError(`That room is full (${s.config.maxPlayers} players).`);
      const seat: Seat = { id: randomBytes(6).toString('base64url'), name, ink: freeInk(s, ink), shape, team: smallestTeam(s), tokenHash: digest(token), sockets: new Set(), ...(sub && { sub }) };
      s.seats.push(seat);
      ack({ ok: true, token, id: seat.id });
      bind(socket, s, { code, kind: 'player', id: seat.id, host: false });
    });

    on(EVENTS.resume, ResumeMsg, ({ code, token }, ack: Ack<{ id: string }>) => {
      const s = find(code);
      const seat = s?.seats.find((x) => same(x.tokenHash, token));
      if (!s || !seat) throw new RuleError('That seat is no longer available.');
      ack({ ok: true, id: seat.id });
      bind(socket, s, { code, kind: 'player', id: seat.id, host: false });
    });

    on(EVENTS.leave, null, (_, ack) => {
      const b = bound.get(socket.id);
      const s = b && sessions.get(b.code);
      if (s && b?.kind === 'player' && (!s.game || s.game.phase === 'over')) { s.seats = s.seats.filter((x) => x.id !== b.id); s.game = null; }
      release(socket);
      ack({ ok: true });
    });

    on(EVENTS.look, LookMsg, ({ ink, shape }, ack) => {
      const { s, seat } = asPlayer();
      lobbyOnly(s);
      if (freeInk(s, ink, seat) !== ink) throw new RuleError(`${INKS[ink].name} is taken. Pick another ink.`);
      seat.ink = ink;
      seat.shape = shape;
      ack({ ok: true });
      broadcast(s);
    });

    on(EVENTS.team, TeamMsg, ({ team }, ack) => {
      const { s, seat } = asPlayer();
      lobbyOnly(s);
      if (team >= s.config.teams.length) throw new RuleError('That team does not exist.');
      seat.team = team;
      ack({ ok: true });
      broadcast(s);
    });

    on(EVENTS.act, ActMsg, (action, ack) => {
      const { s, seat } = asPlayer();
      if (!s.game) throw new RuleError('The game has not started.');
      // Node runs one handler at a time and apply() is synchronous, so two phones can never land on one square.
      commit(s, apply(s.game, seat.id, action, Date.now(), rand));
      ack({ ok: true });
      broadcast(s);
      tick(s);
    });

    on(EVENTS.config, ConfigMsg, ({ config }, ack) => {
      const s = asHost();
      lobbyOnly(s);
      if (config.maxPlayers < s.seats.length) throw new RuleError(`${s.seats.length} players are already in.`);
      s.config = config;
      for (const x of s.seats) if (x.team >= config.teams.length) x.team = smallestTeam(s);
      ack({ ok: true });
      broadcast(s);
    });

    on(EVENTS.move, MoveMsg, ({ player, team }, ack) => {
      const s = asHost();
      lobbyOnly(s);
      const seat = s.seats.find((x) => x.id === player);
      if (!seat) throw new RuleError('That player has gone.');
      if (team >= s.config.teams.length) throw new RuleError('That team does not exist.');
      seat.team = team;
      ack({ ok: true });
      broadcast(s);
    });

    on(EVENTS.shuffle, null, (_, ack) => {
      const s = asHost();
      lobbyOnly(s);
      const order = s.seats.map((x) => [rand(), x] as const).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
      order.forEach((x, k) => { x.team = k % s.config.teams.length; });
      ack({ ok: true });
      broadcast(s);
    });

    on(EVENTS.kick, KickMsg, ({ player }, ack) => {
      const s = asHost();
      const seat = s.seats.find((x) => x.id === player);
      if (!seat) throw new RuleError('That player has already gone.');
      for (const id of seat.sockets) { io.to(id).emit(EVENTS.kicked); bound.delete(id); }
      s.seats = s.seats.filter((x) => x !== seat);
      refuse(seat, 'The host removed that seat.');
      if (s.game) commit(s, removePlayer(s.game, player, Date.now(), rand));
      ack({ ok: true });
      broadcast(s);
      tick(s);
    });

    on(EVENTS.start, null, (_, ack) => {
      const s = asHost();
      if (s.game && s.game.phase !== 'over') throw new RuleError('A game is already running.');
      begin(s);
      ack({ ok: true });
      broadcast(s);
    });

    on(EVENTS.cmd, HostMsg, (cmd, ack) => {
      const s = asHost();
      if (!s.game) throw new RuleError('No game is running.');
      commit(s, host(s.game, cmd, Date.now(), rand));
      ack({ ok: true });
      broadcast(s);
      tick(s);
    });

    on(EVENTS.rematch, null, (_, ack) => {
      const s = asHost();
      if (!s.game || s.game.phase !== 'over') throw new RuleError('Finish this game first.');
      begin(s);
      ack({ ok: true });
      broadcast(s);
    });

    on(EVENTS.lobby, null, (_, ack) => {
      const s = asHost();
      clearTimeout(s.timer);
      s.game = null;
      ack({ ok: true });
      broadcast(s);
    });

    on(EVENTS.decide, DecideMsg, ({ player, allow }, ack) => {
      const s = asHost();
      const seat = s.seats.find((x) => x.id === player);
      const a = seat && asks.get(seat);
      if (!seat || !a) throw new RuleError('That request has already ended.');
      if (!allow) { refuse(seat, 'The host said no.'); return ack({ ok: true }); }
      clearTimeout(a.timer);
      asks.delete(seat);
      const requester = io.sockets.sockets.get(a.socket);
      ack({ ok: true });
      if (!requester) return broadcast(s);
      // A fresh token for the new device; the old one no longer matches any seat.
      const token = newToken();
      seat.tokenHash = digest(token);
      requester.emit(EVENTS.rejoin, { ok: true, token, id: seat.id, code: s.code });
      bind(requester, s, { code: s.code, kind: 'player', id: seat.id, host: false });
    });

    on(EVENTS.close, null, (_, ack) => {
      const s = asHost();
      ack({ ok: true });
      drop(s, EVENTS.closed);
    });

    socket.on('disconnect', () => {
      const mine: Seat | undefined = socket.data.asking;
      if (mine && asks.get(mine)?.socket === socket.id) refuse(mine, 'Gone.');
      release(socket);
    });
  });

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const s of sessions.values()) {
      const online = s.hosts.size + s.tvs.size + s.seats.reduce((n, x) => n + x.sockets.size, 0) > 0;
      if (!online && now - s.touched > SESSION_TTL_MS) drop(s, EVENTS.closed);
    }
  }, 5 * 60 * 1000);
  sweep.unref();

  return {
    sessions,
    close() { flush(); clearInterval(flusher); clearInterval(sweep); for (const s of sessions.values()) clearTimeout(s.timer); for (const a of asks.values()) clearTimeout(a.timer); db.close(); },
  };
}
