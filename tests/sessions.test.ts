import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Server } from 'socket.io';
import { io as connect, type Socket } from 'socket.io-client';
import { signSub } from '../server/club.ts';
import { attach, netKey, windowLimit } from '../server/sessions.ts';
import { EVENTS, type StateMsg } from '../shared/protocol.ts';

async function server(store = ':memory:', askMs?: number) {
  const http = createServer();
  const io = new Server(http);
  const app = attach(io, { store, perIp: 200, askMs });
  await new Promise<void>((r) => http.listen(0, r));
  const url = `http://localhost:${(http.address() as AddressInfo).port}`;
  let stopped = false;
  const stop = () => new Promise<void>((r) => { if (stopped) return r(); stopped = true; app.close(); io.close(); http.close(() => r()); });
  after(stop);
  return { url, app, stop };
}

interface Client { socket: Socket; wire: string[]; last: () => StateMsg; next: (pred: (m: StateMsg) => boolean) => Promise<StateMsg>; call: (e: string, m?: unknown) => Promise<any> }
const clients: Socket[] = [];
after(() => clients.forEach((c) => c.close()));

async function client(url: string, cookie?: string): Promise<Client> {
  const socket = connect(url, { transports: ['websocket'], forceNew: true, reconnection: false, ...(cookie && { extraHeaders: { cookie } }) });
  clients.push(socket);
  let last: StateMsg | null = null;
  const wire: string[] = [];
  const waiters: { pred: (m: StateMsg) => boolean; res: (m: StateMsg) => void }[] = [];
  socket.on(EVENTS.state, (m: StateMsg) => {
    last = m;
    wire.push(JSON.stringify(m));
    for (const w of [...waiters]) if (w.pred(m)) { waiters.splice(waiters.indexOf(w), 1); w.res(m); }
  });
  await new Promise<void>((r) => socket.on('connect', () => r()));
  return {
    socket, wire,
    last: () => last!,
    next: (pred) => (last && pred(last) ? Promise.resolve(last) : new Promise((res) => waiters.push({ pred, res }))),
    call: (e, m) => (m === undefined ? socket.emitWithAck(e) : socket.emitWithAck(e, m)),
  };
}

type P = Client & { id: string; token: string };

async function room(url: string, n = 4, config: object = {}) {
  const tv = await client(url);
  const made = await tv.call(EVENTS.create, { config });
  assert.equal(made.ok, true);
  const players: P[] = [];
  for (let k = 0; k < n; k++) {
    const c = await client(url);
    const r = await c.call(EVENTS.join, { code: made.code, name: `Seer ${k}`, ink: 0, shape: 'circle' });
    assert.equal(r.ok, true, r.error);
    players[k] = Object.assign(c, { id: r.id, token: r.token });
  }
  await tv.next((m) => m.players.length === n);
  return { tv, code: made.code as string, hostToken: made.token as string, players };
}

const byId = (players: P[], id: string) => players.find((p) => p.id === id)!;
const turnOf = (m: StateMsg) => m.game!.turns.at(-1)!;
const answer = (c: Client) => new Promise<any>((r) => c.socket.once(EVENTS.rejoin, r));

test('joining: unique inks are handed out, names are unique, the room fills at the cap', async () => {
  const { url, stop } = await server();
  const { tv, code, players } = await room(url, 3, { maxPlayers: 3 });
  assert.equal(new Set(tv.last().players.map((p) => p.ink)).size, 3, 'everyone asked for ink 0, nobody shares one');
  const late = await client(url);
  assert.match((await late.call(EVENTS.join, { code, name: 'Seer 9', ink: 1, shape: 'star' })).error, /full/);
  assert.match((await players[0].call(EVENTS.look, { ink: tv.last().players[1].ink, shape: 'star' })).error, /taken/);
  assert.equal((await players[0].call(EVENTS.look, { ink: 9, shape: 'star' })).ok, true);
  await stop();
});

test('the secret card and target reach only the clue-giver; TV, host and other phones never carry them', async () => {
  const { url, stop } = await server();
  const { tv, players } = await room(url);
  const marks = players.map((p) => p.wire.length);
  assert.equal((await tv.call(EVENTS.start)).ok, true);
  const s = await tv.next((m) => m.game?.phase === 'pick');
  const giver = byId(players, s.game!.giver!);
  const card = (await giver.next((m) => !!m.you?.secret?.card)).you!.secret!.card!;
  assert.equal((await giver.call(EVENTS.act, { type: 'clue', text: 'Lagoon', slot: 2 })).ok, true);
  const g1 = await tv.next((m) => m.game?.phase === 'guess1');
  assert.equal(turnOf(g1).clue1, 'Lagoon');
  const target = card.targets[2];
  await Promise.all(players.map((p) => p.next((m) => m.game?.phase === 'guess1')));
  const others = [tv, ...players.filter((p) => p !== giver)];
  for (const [k, o] of others.entries()) {
    const since = o === tv ? o.wire : o.wire.slice(marks[k - 1]);
    const text = since.join();
    assert.ok(!text.includes(card.id), 'card id never on another wire');
    assert.ok(!text.includes(`"target":${target}`), 'target never on another wire');
    assert.ok(!text.includes(`"targets"`), 'no card targets on another wire');
  }
  await stop();
});

test('two phones on the same square at the same moment: one marker lands, the other is refused', async () => {
  const { url, stop } = await server();
  const { tv, players } = await room(url, 4);
  await tv.call(EVENTS.start);
  const s = await tv.next((m) => m.game?.phase === 'pick');
  const giver = byId(players, s.game!.giver!);
  await giver.call(EVENTS.act, { type: 'clue', text: 'Clementine', slot: 0 });
  const [a, b, c] = players.filter((p) => p !== giver);
  const [ra, rb] = await Promise.all([a.call(EVENTS.act, { type: 'guess', cell: 77 }), b.call(EVENTS.act, { type: 'guess', cell: 77 })]);
  assert.deepEqual([ra.ok, rb.ok].sort(), [false, true]);
  assert.match((ra.ok ? rb : ra).error, /already on that square/);
  const [r1, r2] = await Promise.all([c.call(EVENTS.act, { type: 'guess', cell: 5 }), c.call(EVENTS.act, { type: 'guess', cell: 6 })]);
  assert.deepEqual([r1.ok, r2.ok].sort(), [false, true], 'a double tap places one marker');
  assert.equal(turnOf(tv.last()).markers.filter((m) => m.cell === 77).length, 1);
  assert.match((await a.call(EVENTS.act, { type: 'guess', cell: 480 })).error, /malformed/);
  await stop();
});

test('a full game over sockets: clues, both guesses, a pass, server scoring, rotation, a winner and a rematch', async () => {
  const { url, stop } = await server();
  const { tv, players } = await room(url, 3, { revealSeconds: 5, tiebreak: false });
  await tv.call(EVENTS.start);
  let s = await tv.next((m) => m.game?.phase === 'pick');
  let words = 0;
  const givers: string[] = [];
  for (let guard = 0; guard < 40 && s.game!.phase !== 'over'; guard++) {
    const g = s.game!;
    const giver = byId(players, g.giver!);
    givers.push(giver.id);
    const card = (await giver.next((m) => !!m.you?.secret?.card && m.game?.giver === giver.id)).you!.secret!.card!;
    const target = card.targets[1];
    assert.equal((await giver.call(EVENTS.act, { type: 'clue', text: `Moss${'abcdefghij'[words++]}`, slot: 1 })).ok, true);
    const [a, b] = players.filter((p) => p !== giver);
    // a lands on the target, b two squares off.
    const off = target % 30 < 28 ? target + 2 : target - 2;
    assert.equal((await a.call(EVENTS.act, { type: 'guess', cell: target })).ok, true);
    assert.equal((await b.call(EVENTS.act, { type: 'guess', cell: off })).ok, true);
    await tv.next((m) => m.game?.phase === 'clue2');
    if (givers.length % 2) {
      assert.equal((await giver.call(EVENTS.act, { type: 'pass' })).ok, true);
    } else {
      assert.equal((await giver.call(EVENTS.act, { type: 'clue', text: `Damp fern${'abcdefghij'[words++]}` })).ok, true);
      await a.call(EVENTS.act, { type: 'guess', cell: target + (target >= 30 ? -30 : 30) });
      await b.call(EVENTS.act, { type: 'guess', cell: off >= 30 ? off - 30 : off + 30 });
    }
    const rev = await tv.next((m) => m.game?.phase === 'reveal');
    const t = turnOf(rev);
    assert.equal(t.target, target, 'the TV learns the target at the reveal');
    const exact = t.markers.find((m) => m.by === a.id && m.round === 0)!;
    assert.equal(exact.points, 3);
    assert.equal(t.markers.find((m) => m.by === b.id && m.round === 0)!.points, 1);
    // Three players: two points per marker in the frame.
    assert.equal(t.giverPoints, 2 * t.markers.filter((m) => (m.points ?? 0) >= 2).length);
    assert.equal((await tv.call(EVENTS.cmd, { type: 'next' })).ok, true, 'host skips the reveal timer');
    s = await tv.next((m) => m.game!.phase !== 'reveal');
  }
  assert.equal(s.game!.phase, 'over');
  assert.equal(givers.length, 6, 'three players give clues twice each');
  assert.deepEqual(givers.slice(3), givers.slice(0, 3), 'the same clockwise rotation twice');
  const total = Object.values(s.game!.scores).reduce((a, b) => a + b, 0);
  assert.ok(total > 0);
  assert.equal(s.history.length, 1);
  assert.equal((await players[0].call(EVENTS.rematch)).error, 'Only the host can do that.');
  assert.equal((await tv.call(EVENTS.rematch)).ok, true);
  assert.equal((await tv.next((m) => m.game?.phase === 'pick')).game!.turns.length, 1);
  await stop();
});

test('team mode over sockets: one shared marker per team', async () => {
  const { url, stop } = await server();
  const { tv, players } = await room(url, 4, { mode: 'teams' });
  await tv.call(EVENTS.start);
  const s = await tv.next((m) => m.game?.phase === 'pick');
  const giver = byId(players, s.game!.giver!);
  await giver.call(EVENTS.act, { type: 'clue', text: 'Saffron', slot: 0 });
  const others = players.filter((p) => p !== giver);
  const mates = others.filter((p) => s.game!.team[p.id] !== s.game!.team[giver.id]);
  assert.equal((await mates[0].call(EVENTS.act, { type: 'guess', cell: 100 })).ok, true);
  assert.match((await mates[1].call(EVENTS.act, { type: 'guess', cell: 101 })).error, /team has already/);
  await stop();
});

test('host powers need the key; a refreshed phone gets its seat and its card back', async () => {
  const { url, stop } = await server();
  const { tv, code, hostToken, players } = await room(url);
  assert.match((await players[0].call(EVENTS.start)).error, /Only the host/);
  assert.match((await players[0].call(EVENTS.claim, { token: 'x'.repeat(32) })).error, /does not match/);
  await tv.call(EVENTS.start);
  const s = await tv.next((m) => m.game?.phase === 'pick');
  const giver = byId(players, s.game!.giver!);
  const card = (await giver.next((m) => !!m.you?.secret?.card)).you!.secret!.card!;
  giver.socket.close();
  await tv.next((m) => m.players.find((p) => p.id === giver.id)?.online === false);
  const again = await client(url);
  assert.equal((await again.call(EVENTS.resume, { code, token: 'y'.repeat(32) })).ok, false);
  assert.equal((await again.call(EVENTS.resume, { code, token: giver.token })).id, giver.id);
  assert.equal((await again.next((m) => !!m.you?.secret?.card)).you!.secret!.card!.id, card.id);
  const phoneHost = players.find((p) => p !== giver)!;
  assert.equal((await phoneHost.call(EVENTS.claim, { token: hostToken })).ok, true);
  const hosted = await phoneHost.next((m) => m.host);
  assert.equal(hosted.you!.secret!.card, null, 'hosting from a phone does not reveal the card');
  assert.equal((await phoneHost.call(EVENTS.cmd, { type: 'pause' })).ok, true);
  assert.match((await again.call(EVENTS.act, { type: 'clue', text: 'Tide', slot: 0 })).error, /paused/);
  await stop();
});

/** A started 3-player room whose clue-giver has dropped. */
async function dropped(url: string) {
  const r = await room(url, 3);
  await r.tv.call(EVENTS.start);
  const s = await r.tv.next((m) => m.game?.phase === 'pick');
  const giver = byId(r.players, s.game!.giver!);
  const card = (await giver.next((m) => !!m.you?.secret?.card)).you!.secret!.card!;
  const name = s.players.find((p) => p.id === giver.id)!.name;
  const thief = await client(url);
  assert.match((await thief.call(EVENTS.join, { code: r.code, name, ink: 1, shape: 'star' })).error, /already uses that name/, 'a connected seat cannot be taken');
  giver.socket.close();
  const off = await r.tv.next((m) => m.players.find((p) => p.id === giver.id)?.online === false);
  assert.equal(off.players.length, 3, 'the seat stays after a disconnect');
  assert.equal(off.game!.giver, giver.id);
  return { ...r, giver, card, name, thief };
}

test('a name claim on a new device waits for the host; Allow hands over the seat and its card, and the old token dies', async () => {
  const { url, stop } = await server();
  const { tv, code, giver, card, name, thief } = await dropped(url);
  const phone = await client(url);
  const r = await phone.call(EVENTS.join, { code, name: name.toUpperCase(), ink: 1, shape: 'star' });
  assert.deepEqual(r, { ok: true, pending: true }, 'no token and no seat on a name alone');
  const asked = await tv.next((m) => !!m.asks?.length);
  assert.deepEqual(asked.asks, [{ id: giver.id, name }]);
  assert.equal(phone.wire.length, 0, 'the requester sees nothing before approval');
  assert.match((await thief.call(EVENTS.join, { code, name, ink: 1, shape: 'star' })).error, /already asked/, 'one pending request per seat');
  assert.match((await thief.call(EVENTS.decide, { player: giver.id, allow: true })).error, /Only the host/);
  const got = answer(phone);
  assert.equal((await tv.call(EVENTS.decide, { player: giver.id, allow: true })).ok, true);
  const a = await got;
  assert.equal(a.ok, true);
  assert.equal(a.id, giver.id);
  assert.equal((await phone.next((m) => !!m.you?.secret?.card)).you!.secret!.card!.id, card.id, 'same private state');
  assert.deepEqual((await tv.next((m) => m.players.find((p) => p.id === giver.id)?.online === true)).asks, []);
  const old = await client(url);
  assert.equal((await old.call(EVENTS.resume, { code, token: giver.token })).ok, false, 'the old token stops working');
  assert.equal((await old.call(EVENTS.resume, { code, token: a.token })).id, giver.id, 'the new token resumes');
  assert.match((await thief.call(EVENTS.join, { code, name: 'Stranger', ink: 1, shape: 'star' })).error, /already started/);
  await stop();
});

test('Deny, expiry and the seat reconnecting all cancel a name claim; with no host it is refused', async () => {
  const { url, stop } = await server(':memory:', 300);
  const { tv, code, giver, name } = await dropped(url);
  const phone = await client(url);
  const claim = () => phone.call(EVENTS.join, { code, name, ink: 1, shape: 'star' });

  assert.equal((await claim()).pending, true);
  let got = answer(phone);
  await tv.call(EVENTS.decide, { player: giver.id, allow: false });
  assert.match((await got).error, /said no/);

  got = answer(phone);
  assert.equal((await claim()).pending, true);
  assert.match((await got).error, /Nobody let you back in/, 'the request expires');

  assert.equal((await claim()).pending, true);
  got = answer(phone);
  const old = await client(url);
  assert.equal((await old.call(EVENTS.resume, { code, token: giver.token })).id, giver.id, 'the old device still resumes');
  assert.match((await got).error, /back on its own device/);
  assert.match((await tv.call(EVENTS.decide, { player: giver.id, allow: true })).error, /already ended/);
  assert.equal(phone.wire.length, 0, 'the requester never saw the room');
  assert.equal((await phone.call(EVENTS.resume, { code, token: giver.token })).id, giver.id, 'the old token was never revoked');

  tv.socket.close();
  old.socket.close();
  phone.socket.close();
  await new Promise((r) => setTimeout(r, 100));
  const late = await client(url);
  assert.match((await late.call(EVENTS.join, { code, name, ink: 1, shape: 'star' })).error, /Nobody is hosting/);
  await stop();
});

test('a verified Club account takes its seat back silently; an unsigned or forged cookie does not', async () => {
  const { url, stop } = await server();
  const { tv, code } = await room(url, 2);
  const id = `tint_club_id=${signSub('u-1')}`;
  const first = await client(url, id);
  const seat = await first.call(EVENTS.join, { code, name: 'Iris', ink: 3, shape: 'star' });
  await tv.call(EVENTS.start);
  first.socket.close();
  await tv.next((m) => m.players.find((p) => p.id === seat.id)?.online === false);

  const [v, m] = signSub('u-1').split('.');
  const forged = [
    `tint_club=${Buffer.from(JSON.stringify({ sub: 'u-1', name: 'Iris' })).toString('base64url')}`,
    `tint_club_id=${v}`,
    `tint_club_id=${v}.${m.slice(0, -2)}AA`,
    `tint_club_id=${Buffer.from(JSON.stringify({ sub: 'u-1', exp: Date.now() + 1e9 })).toString('base64url')}.${m}`,
    `tint_club_id=${signSub('u-1', Date.now() - 31 * 86400_000)}`,
    `tint_club_id=${signSub('u-2')}`,
  ];
  for (const cookie of forged) {
    const c = await client(url, cookie);
    const r = await c.call(EVENTS.join, { code, name: 'Iris', ink: 3, shape: 'star' });
    assert.equal(r.pending, true, `no silent reclaim with ${cookie}`);
    c.socket.close();
    await tv.next((x) => !x.asks?.length);
  }

  const back = await client(url, id);
  const r = await back.call(EVENTS.join, { code, name: 'iris', ink: 3, shape: 'star' });
  assert.equal(r.id, seat.id, 'verified sub gets the same seat');
  await back.next((x) => x.you?.id === seat.id);
  const old = await client(url);
  assert.equal((await old.call(EVENTS.resume, { code, token: seat.token })).ok, false, 'the old token stops working');
  await stop();
});

test('kicking the clue-giver passes the turn on', async () => {
  const { url, stop } = await server();
  const { tv, players } = await room(url, 4);
  await tv.call(EVENTS.start);
  const s = await tv.next((m) => m.game?.phase === 'pick');
  const giver = byId(players, s.game!.giver!);
  const kicked = new Promise<void>((r) => giver.socket.on(EVENTS.kicked, () => r()));
  assert.equal((await tv.call(EVENTS.kick, { player: giver.id })).ok, true);
  await kicked;
  const after = await tv.next((m) => m.players.length === 3);
  assert.notEqual(after.game!.giver, giver.id);
  assert.equal(after.game!.phase, 'pick');
  await stop();
});

test('rooms survive a server restart; the reveal comes back paused', async () => {
  const store = join(mkdtempSync(join(tmpdir(), 'tint-')), 's.db');
  const first = await server(store);
  const { tv, code, hostToken, players } = await room(first.url, 3);
  await tv.call(EVENTS.start);
  const s = await tv.next((m) => m.game?.phase === 'pick');
  const giver = byId(players, s.game!.giver!);
  await giver.call(EVENTS.act, { type: 'clue', text: 'Velvet', slot: 0 });
  for (const p of players.filter((p) => p !== giver)) await p.call(EVENTS.act, { type: 'guess', cell: players.indexOf(p) * 50 });
  await giver.call(EVENTS.act, { type: 'pass' });
  await tv.next((m) => m.game?.phase === 'reveal');
  await new Promise((r) => setTimeout(r, 1100)); // one flush
  await first.stop();
  const second = await server(store);
  const host = await client(second.url);
  assert.equal((await host.call(EVENTS.hostResume, { code, token: hostToken })).ok, true);
  const back = await host.next((m) => !!m.game);
  assert.equal(back.game!.phase, 'reveal');
  assert.notEqual(back.game!.paused, null);
  await second.stop();
});

test('wrong codes from one network never block a join or a reconnect to a live room', async () => {
  const { url, stop } = await server();
  const { code, players } = await room(url, 3);
  const noisy = await Promise.all(Array.from({ length: 5 }, () => client(url)));
  let refused = 0;
  for (let k = 0; k < 65; k++) {
    const r = await noisy[k % 5].call(EVENTS.join, { code: 'ZZZZ', name: 'Typo', ink: 0, shape: 'circle' });
    if (/Too many/.test(r.error)) refused++;
  }
  assert.ok(refused > 0, 'misses do get limited');
  const late = await client(url);
  assert.equal((await late.call(EVENTS.join, { code, name: 'Late one', ink: 1, shape: 'star' })).ok, true);
  const back = await client(url);
  assert.equal((await back.call(EVENTS.resume, { code, token: players[0].token })).ok, true);
  await stop();
});

test('one network cannot fill the server with rooms', async () => {
  const { url, stop } = await server();
  const screens = await Promise.all(Array.from({ length: 3 }, () => client(url)));
  const results = [];
  for (let k = 0; k < 12; k++) results.push(await screens[k % 3].call(EVENTS.create, {}));
  assert.equal(results.filter((r) => r.ok).length, 10);
  assert.match(results.at(-1).error, /Too many new rooms/);
  await stop();
});

test('limits key IPv6 on the /64 and IPv4 on the address', () => {
  assert.equal(netKey('2001:db8:1:2:aaaa::1'), netKey('2001:db8:1:2:ffff:1:2:3'));
  assert.notEqual(netKey('2001:db8:1:2::1'), netKey('2001:db8:1:3::1'));
  assert.equal(netKey('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(netKey('::ffff:203.0.113.9'), '203.0.113.9');
  assert.equal(netKey('fe80::1%eth0'), 'fe80:0:0:0::/64');
  assert.equal(netKey('203.0.113.9'), '203.0.113.9');
});

test('a flood of fresh keys does not reset a key that is still over its limit', async () => {
  const hit = windowLimit(1, 40, 3);
  for (const k of ['b', 'c', 'd']) hit(k);
  await new Promise((r) => setTimeout(r, 60));
  hit('a');
  assert.equal(hit('a'), true, 'second hit inside the window is over');
  hit('e'); // over the cap: the quiet keys go, 'a' stays
  assert.equal(hit('a'), true);
});
