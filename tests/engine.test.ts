import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cellById } from '../shared/board.ts';
import { cardById } from '../shared/cards.ts';
import { clueProblem } from '../shared/clue.ts';
import { type Config, DEFAULT_CONFIG } from '../shared/config.ts';
import { type GameState, apply, advance, current, host, newGame, privateView, publicView, removePlayer, scores } from '../shared/engine.ts';

const rand = (() => { let s = 7; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();
const cfg = (patch: Partial<Config> = {}): Config => ({ ...DEFAULT_CONFIG, ...patch });
const ids = (n: number) => Array.from({ length: n }, (_, k) => `p${k}`);
const cell = (id: string) => cellById(id)!.i;
const solo = (n: number, c = cfg()) => newGame(c, ids(n), {}, rand, 0);

/** Give a first clue on the slot whose target is known, and return that target. */
function clue1(s: GameState, slot = 0, text = 'Matcha') {
  const t = current(s)!;
  const target = cardById(t.card)!.targets[slot];
  return { s: apply(s, t.giver, { type: 'clue', text, slot }, 1, rand), target };
}
const guessers = (s: GameState) => s.players.filter((p) => p !== current(s)!.giver);
const shift = (cellIx: number, dr: number, dc: number) => cellIx + dr * 30 + dc;
/** A target away from the board edges so every offset below stays on the board. */
function centred(s: GameState) {
  for (let slot = 0; slot < 4; slot++) {
    const t = cardById(current(s)!.card)!.targets[slot];
    const r = Math.floor(t / 30), c = t % 30;
    if (r >= 2 && r <= 13 && c >= 2 && c <= 27) return slot;
  }
  return -1;
}
function centredGame(n: number, c = cfg()) {
  for (;;) {
    const s = solo(n, c);
    const slot = centred(s);
    if (slot >= 0) return { s, slot };
  }
}

test('clue rules: one word, then two; no basic colours, positions, numbers or repeats', () => {
  const r = DEFAULT_CONFIG.rules;
  assert.equal(clueProblem('Espresso', 1, r), null);
  assert.equal(clueProblem('Iced Latte', 2, r), null);
  assert.equal(clueProblem('lavender', 1, r), null);
  assert.equal(clueProblem('periwinkle', 1, r), null);
  assert.equal(clueProblem('sea-foam', 1, r), null);
  assert.match(clueProblem('ocean blue', 1, r)!, /One word/);
  assert.match(clueProblem('latte', 2, r)!, /two words/);
  for (const w of ['red', 'Reddish', 'bluey', 'greener', 'Grey', 'gray', 'whitish', 'pinks', 'purplish', 'orangey']) assert.match(clueProblem(w, 1, r)!, /basic colour/, w);
  assert.match(clueProblem('sky blue', 2, r)!, /basic colour/);
  for (const w of ['C14', '14', 'left', 'corner']) assert.ok(clueProblem(w, 1, r), w);
  assert.match(clueProblem('bit darker', 2, r)!, /points at the board/);
  assert.match(clueProblem('Coffee', 1, r, ['coffee'])!, /already used/);
  assert.equal(clueProblem('red', 1, { ...r, banBasic: false }), null, 'the rule can be switched off');
  assert.equal(clueProblem('Coffee', 1, { ...r, noRepeat: false }, ['coffee']), null);
});

test('a full turn: target secret until the reveal, both guesses, exact/frame/ring scoring, giver points', () => {
  const { s: s0, slot } = centredGame(5);
  const giver = current(s0)!.giver;
  assert.deepEqual(publicView(s0).turns[0].card, null, 'the card is not public');
  assert.ok(privateView(s0, giver).card, 'the giver sees their card');
  assert.equal(privateView(s0, guessers(s0)[0]).card, null);
  let { s, target } = clue1(s0, slot);
  assert.equal(s.phase, 'guess1');
  assert.equal(publicView(s).turns[0].target, null);
  assert.ok(!JSON.stringify(publicView(s)).includes(`"target":${target}`));
  const [a, b, c, d] = guessers(s);
  s = apply(s, a, { type: 'guess', cell: target }, 2, rand); // exact, 3
  assert.throws(() => apply(s, a, { type: 'guess', cell: shift(target, 0, 1) }, 2, rand), /already down/);
  assert.throws(() => apply(s, b, { type: 'guess', cell: target }, 2, rand), /already on that square/);
  assert.throws(() => apply(s, giver, { type: 'guess', cell: 0 }, 2, rand), /gave the clue/);
  s = apply(s, b, { type: 'guess', cell: shift(target, 1, 1) }, 2, rand); // frame diagonal, 2
  s = apply(s, c, { type: 'guess', cell: shift(target, 2, -2) }, 2, rand); // ring diagonal, 1
  s = apply(s, d, { type: 'guess', cell: shift(target, -2, 5) }, 2, rand); // far, 0
  assert.equal(s.phase, 'clue2');
  assert.throws(() => apply(s, giver, { type: 'clue', text: 'Much greener' }, 3, rand), /basic colour/);
  s = apply(s, giver, { type: 'clue', text: 'Ceremonial whisk' }, 3, rand);
  assert.equal(s.phase, 'guess2');
  s = apply(s, a, { type: 'guess', cell: shift(target, -1, 0) }, 4, rand); // 2
  s = apply(s, b, { type: 'guess', cell: shift(target, 0, -2) }, 4, rand); // 1
  s = apply(s, c, { type: 'guess', cell: shift(target, -1, -1) }, 4, rand); // 2
  assert.equal(s.phase, 'guess2');
  s = apply(s, d, { type: 'guess', cell: shift(target, 3, 0) }, 4, rand); // 0
  assert.equal(s.phase, 'reveal');
  const sc = scores(s);
  assert.equal(sc[a], 5);
  assert.equal(sc[b], 3);
  assert.equal(sc[c], 3);
  assert.equal(sc[d] ?? 0, 0);
  assert.equal(sc[giver], 4, 'one point per marker inside the frame (exact counts)');
  const pub = publicView(s).turns[0];
  assert.equal(pub.target, target, 'revealed after scoring');
  assert.equal(pub.card!.targets[slot], target);
  assert.equal(privateView(s, giver).card, null);
});

test('three players: the clue-giver scores two per marker in the frame', () => {
  const { s: s0, slot } = centredGame(3);
  let { s, target } = clue1(s0, slot);
  const [a, b] = guessers(s);
  s = apply(s, a, { type: 'guess', cell: target }, 2, rand);
  s = apply(s, b, { type: 'guess', cell: shift(target, 2, 0) }, 2, rand);
  s = apply(s, current(s)!.giver, { type: 'pass' }, 3, rand);
  assert.equal(s.phase, 'reveal', 'passing skips the second guesses');
  assert.equal(current(s)!.markers.length, 2);
  assert.equal(scores(s)[current(s)!.giver], 2);
});

test('second guess may reuse your own first square only when the house allows it', () => {
  for (const sameSquare of [false, true]) {
    let { s, target } = clue1(solo(4, cfg({ sameSquare })));
    const g = guessers(s);
    g.forEach((p, k) => { s = apply(s, p, { type: 'guess', cell: k === 0 ? target : (target + 100 + k * 7) % 480 }, 2, rand); });
    s = apply(s, current(s)!.giver, { type: 'clue', text: 'Pea soup' }, 3, rand);
    const again = () => apply(s, g[0], { type: 'guess', cell: target }, 4, rand);
    if (sameSquare) assert.equal(again().phase, 'guess2'); else assert.throws(again, /already on that square/);
    assert.throws(() => apply(s, g[1], { type: 'guess', cell: target }, 4, rand), /already on that square/, 'never someone else\'s');
  }
});

/** Play every turn with everyone guessing far from... the target or on it. */
function playOut(s: GameState, exact: (p: string) => boolean = () => false) {
  let words = 0;
  const word = () => `Word${'abcdefghij'[words % 10]}${'klmnopqrst'[Math.floor(words++ / 10) % 10]}`;
  for (let guard = 0; guard < 100 && s.phase !== 'over'; guard++) {
    if (s.phase === 'reveal') { s = advance(s, current(s)!.revealedAt! + 60_000, rand); continue; }
    const r = clue1(s, 0, word());
    s = r.s;
    let k = 0;
    for (const p of [...current(s)!.guessers]) {
      const id = s.config.mode === 'solo' ? p : s.players.find((x) => `t${s.team[x]}` === p && x !== current(s)!.giver)!;
      s = apply(s, id, { type: 'guess', cell: exact(id) ? r.target : (r.target + 200 + 31 * k++) % 480 }, 2, rand);
    }
    if (s.phase === 'clue2') s = apply(s, current(s)!.giver, { type: 'pass' }, 3, rand);
  }
  return s;
}

test('rotation and game length: twice each for 3 to 6 players, once each for 7 to 10', () => {
  for (const [n, each] of [[3, 2], [6, 2], [7, 1], [10, 1]] as const) {
    const s = playOut(solo(n, cfg({ tiebreak: false })));
    assert.equal(s.phase, 'over');
    assert.equal(s.turns.length, n * each, `${n} players`);
    const per = Object.fromEntries(ids(n).map((p) => [p, s.turns.filter((t) => t.giver === p).length]));
    assert.ok(Object.values(per).every((v) => v === each), JSON.stringify(per));
    // Clockwise: each turn's giver sits right after the previous one.
    for (let k = 1; k < s.turns.length; k++) assert.equal(ids(n).indexOf(s.turns[k].giver), (ids(n).indexOf(s.turns[k - 1].giver) + 1) % n);
  }
});

test('a tie at the end plays tie-break turns among the tied, then stops', () => {
  const s = playOut(solo(4));
  // Nobody scored, so all four are tied; each tie-break leaves the giver out and scores nothing.
  assert.equal(s.phase, 'over');
  assert.equal(s.tiebreaks, 3);
  assert.equal(s.turns.filter((t) => t.tiebreak).length, 3);
  const won = playOut(solo(4), (p) => p === 'p1');
  assert.equal(won.tiebreaks, 0, 'a clear winner needs no tie-break');
});

test('team mode: one marker per team, shared points, teams alternate giving clues', () => {
  const team = { p0: 0, p1: 0, p2: 1, p3: 1, p4: 1 };
  let s = newGame(cfg({ mode: 'teams', tiebreak: false }), ids(5), team, rand, 0);
  assert.equal(s.turns.length, 1);
  const giver = current(s)!.giver;
  const r = clue1(s);
  s = r.s;
  const mates = s.players.filter((p) => p !== giver);
  assert.deepEqual(current(s)!.guessers.sort(), ['t0', 't1']);
  const t0 = mates.find((p) => team[p as keyof typeof team] === 0)!;
  const t1 = mates.filter((p) => team[p as keyof typeof team] === 1);
  s = apply(s, t1[0], { type: 'guess', cell: r.target }, 2, rand);
  assert.throws(() => apply(s, t1[1], { type: 'guess', cell: (r.target + 50) % 480 }, 2, rand), /team has already/);
  s = apply(s, t0, { type: 'guess', cell: (r.target + 200) % 480 }, 2, rand);
  s = apply(s, giver, { type: 'pass' }, 3, rand);
  const sc = scores(s);
  const gTeam = `t${team[giver as keyof typeof team]}`;
  assert.equal(sc.t1, 3 + (gTeam === 't1' ? 1 : 0));
  const full = playOut(newGame(cfg({ mode: 'teams', tiebreak: false }), ids(5), team, rand, 0));
  const seq = full.turns.map((t) => team[t.giver as keyof typeof team]);
  for (let k = 1; k < 4; k++) assert.notEqual(seq[k], seq[k - 1], 'teams alternate');
});

test('host tools: skip, restart, pause, force-close guessing, end; removing players keeps the game going', () => {
  let s = solo(5);
  const first = current(s)!.giver;
  s = host(s, { type: 'skip' }, 1, rand);
  assert.notEqual(current(s)!.giver, first);
  let r = clue1(s, 0, 'Bubblegum');
  s = host(r.s, { type: 'restart' }, 2, rand);
  assert.equal(s.phase, 'pick');
  assert.equal(current(s)!.markers.length, 0);
  r = clue1(s, 0, 'Bubblegum');
  s = host(r.s, { type: 'pause' }, 2, rand);
  assert.throws(() => apply(s, guessers(s)[0], { type: 'guess', cell: 0 }, 2, rand), /paused/);
  s = host(s, { type: 'resume' }, 2, rand);
  s = apply(s, guessers(s)[0], { type: 'guess', cell: r.target }, 2, rand);
  s = host(s, { type: 'next' }, 3, rand);
  assert.equal(s.phase, 'clue2', 'absent guessers are skipped');
  // Kick the clue-giver mid-turn: the turn moves on to the next giver.
  const g = current(s)!.giver;
  s = removePlayer(s, g, 4, rand);
  assert.equal(s.phase, 'pick');
  assert.notEqual(current(s)!.giver, g);
  assert.ok(!s.queue.slice(s.next).includes(g));
  // Kick the last missing guesser: guessing closes.
  r = clue1(s, 0, 'Sorbet');
  s = r.s;
  const gs = guessers(s);
  gs.slice(0, -1).forEach((p, k) => { s = apply(s, p, { type: 'guess', cell: (r.target + 40 * (k + 1)) % 480 }, 5, rand); });
  s = removePlayer(s, gs.at(-1)!, 6, rand);
  assert.equal(s.phase, 'clue2');
  s = host(s, { type: 'end' }, 7, rand);
  assert.equal(s.phase, 'over');
});
