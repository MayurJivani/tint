// The rules as a pure state machine. No sockets, no clocks: callers pass `now` and a random source,
// so the server and the tests run the same code. Scoring happens here and nowhere else.
import { guessPoints, inFrame, isCell } from './board.ts';
import { CARDS, type ColourCard, cardById } from './cards.ts';
import { type ClueRules, clueProblem, normalClue } from './clue.ts';
import { type Config, MAX_TIEBREAKS, MIN_PER_TEAM, MIN_PLAYERS, cluesEach } from './config.ts';

export type Rand = () => number;
export type Phase = 'pick' | 'guess1' | 'clue2' | 'guess2' | 'reveal' | 'over';

export interface Marker {
  /** Who scores it: a player id, or "t0".."t3" in team mode. */
  key: string;
  /** Who placed it. */
  by: string;
  round: 0 | 1;
  cell: number;
  at: number;
  points: number | null;
}

export interface Turn {
  giver: string;
  giverKey: string;
  card: string;
  redraws: number;
  /** Board cell index. Secret until the reveal. */
  target: number | null;
  clue1: string | null;
  clue2: string | null;
  passed: boolean;
  /** Keys that guess this turn. */
  guessers: string[];
  markers: Marker[];
  giverPoints: number | null;
  tiebreak: boolean;
  startedAt: number;
  revealedAt: number | null;
}

export interface GameState {
  config: Config;
  /** Seat order, which is also the clockwise order. */
  players: string[];
  team: Record<string, number>;
  /** Every scheduled clue-giver, in order. */
  queue: string[];
  /** Index of the next queue entry to play. */
  next: number;
  phase: Phase;
  turns: Turn[];
  deck: string[];
  used: string[];
  tied: string[] | null;
  tiebreaks: number;
  endsAt: number;
  paused: number | null;
  startedAt: number;
  finishedAt: number | null;
}

export type Action =
  | { type: 'redraw' }
  | { type: 'clue'; text: string; slot?: number }
  | { type: 'pass' }
  | { type: 'guess'; cell: number };

export type HostCommand =
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'next' }
  | { type: 'skip' }
  | { type: 'restart' }
  | { type: 'end' };

export class RuleError extends Error {}
function fail(msg: string): never { throw new RuleError(msg); }

export function shuffle<T>(xs: readonly T[], rand: Rand): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const keyOf = (s: Pick<GameState, 'config' | 'team'>, id: string) => (s.config.mode === 'solo' ? id : `t${s.team[id]}`);
export const current = (s: GameState) => (s.phase === 'over' ? null : s.turns.at(-1) ?? null);

/** Readable reason the lobby cannot start, or null. Shared by the server and the host screen. */
export function startProblem(c: Config, team: Record<string, number>, ids: string[]): string | null {
  if (ids.length < MIN_PLAYERS) return `TINT needs at least ${MIN_PLAYERS} players.`;
  if (ids.length > c.maxPlayers) return `This room takes ${c.maxPlayers} players at most.`;
  if (c.mode === 'teams') {
    for (let t = 0; t < c.teams.length; t++) {
      if (ids.filter((id) => team[id] === t).length < MIN_PER_TEAM) return `${c.teams[t].name} needs at least ${MIN_PER_TEAM} players.`;
    }
    if (ids.some((id) => !(team[id] >= 0 && team[id] < c.teams.length))) return 'Everyone needs a team.';
  }
  return null;
}

export function newGame(config: Config, ids: string[], team: Record<string, number>, rand: Rand, now: number): GameState {
  if (new Set(ids).size !== ids.length) fail('Every player needs a distinct id.');
  const problem = startProblem(config, team, ids);
  if (problem) fail(problem);
  const t: Record<string, number> = {};
  for (const id of ids) t[id] = config.mode === 'solo' ? 0 : team[id];
  // Clockwise from a random seat. In team mode the teams take turns giving clues.
  const start = Math.floor(rand() * ids.length);
  let order = [...ids.slice(start), ...ids.slice(0, start)];
  if (config.mode === 'teams') {
    const byTeam = config.teams.map((_, k) => order.filter((id) => t[id] === k));
    order = Array.from({ length: Math.max(...byTeam.map((x) => x.length)) }, (_, r) => byTeam.flatMap((x) => (x[r] ? [x[r]] : []))).flat();
  }
  const s: GameState = {
    config, players: [...ids], team: t,
    queue: Array.from({ length: cluesEach(ids.length) }, () => order).flat(), next: 0,
    phase: 'pick', turns: [], deck: [], used: [], tied: null, tiebreaks: 0,
    endsAt: 0, paused: null, startedAt: now, finishedAt: null,
  };
  nextTurn(s, now, rand);
  return s;
}

function draw(s: GameState, rand: Rand) {
  if (!s.deck.length) s.deck = shuffle(CARDS.filter((c) => s.config.themes.includes(c.theme)).map((c) => c.id), rand);
  return s.deck.shift()!;
}

function allKeys(s: GameState) {
  return [...new Set(s.players.map((p) => keyOf(s, p)))];
}

function startTurn(s: GameState, giver: string, now: number, rand: Rand, tiebreak = false) {
  const giverKey = keyOf(s, giver);
  s.turns.push({
    giver, giverKey, card: draw(s, rand), redraws: 0, target: null, clue1: null, clue2: null, passed: false,
    // Teammates of the clue-giver still guess as a team; the giver never does.
    guessers: (tiebreak && s.tied ? s.tied : allKeys(s)).filter((k) => s.players.some((p) => p !== giver && keyOf(s, p) === k)),
    markers: [], giverPoints: null, tiebreak, startedAt: now, revealedAt: null,
  });
  s.phase = 'pick';
  s.endsAt = 0;
  s.paused = null;
}

export function scores(s: Pick<GameState, 'turns'>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const t of s.turns) {
    if (t.giverPoints === null) continue;
    out[t.giverKey] = (out[t.giverKey] ?? 0) + t.giverPoints;
    for (const m of t.markers) out[m.key] = (out[m.key] ?? 0) + (m.points ?? 0);
  }
  return out;
}

/** Keys sharing the top score, among those still in the game. */
export function leaders(s: GameState) {
  const sc = scores(s);
  const keys = allKeys(s);
  const top = Math.max(...keys.map((k) => sc[k] ?? 0));
  return keys.filter((k) => (sc[k] ?? 0) === top);
}

function finish(s: GameState, now: number) {
  s.phase = 'over';
  s.endsAt = 0;
  s.paused = null;
  s.finishedAt = now;
}

function nextTurn(s: GameState, now: number, rand: Rand) {
  if (s.players.length < 2) return finish(s, now);
  if (s.next < s.queue.length) return startTurn(s, s.queue[s.next++], now, rand);
  const tied = leaders(s);
  if (!s.config.tiebreak || tied.length < 2 || s.tiebreaks >= MAX_TIEBREAKS) return finish(s, now);
  // Someone outside the tie gives the clue when possible, so no tied player loses a guess to it.
  const last = s.turns.at(-1)?.giver;
  const from = Math.max(0, s.players.indexOf(last ?? '') + 1);
  const round = [...s.players.slice(from), ...s.players.slice(0, from)];
  const giver = round.find((p) => !tied.includes(keyOf(s, p))) ?? round[0];
  s.tied = tied;
  s.tiebreaks++;
  startTurn(s, giver, now, rand, true);
}

function reveal(s: GameState, t: Turn, now: number) {
  for (const m of t.markers) m.points = guessPoints(m.cell, t.target!);
  // The clue-giver scores per marker inside the frame; double in a three-player game. Nothing in a tie-break.
  const per = s.config.mode === 'solo' && s.players.length === 3 ? 2 : 1;
  t.giverPoints = t.tiebreak ? 0 : t.markers.filter((m) => inFrame(m.cell, t.target!)).length * per;
  t.revealedAt = now;
  s.phase = 'reveal';
  s.endsAt = now + s.config.revealSeconds * 1000;
}

/** Who still owes a marker in the current guessing phase. */
export function waiting(s: GameState): string[] {
  const t = current(s);
  if (!t || (s.phase !== 'guess1' && s.phase !== 'guess2')) return [];
  const round = s.phase === 'guess1' ? 0 : 1;
  return t.guessers.filter((k) => !t.markers.some((m) => m.key === k && m.round === round));
}

/** Close a guessing phase; anyone missing simply has no marker this time. */
function closeGuessing(s: GameState, t: Turn, now: number) {
  if (s.phase === 'guess1') s.phase = 'clue2';
  else reveal(s, t, now);
}

const rules = (s: GameState): ClueRules => s.config.rules;

export function apply(prev: GameState, by: string, action: Action, now: number, _rand: Rand): GameState {
  if (!(by in prev.team)) fail('You are not in this game.');
  if (prev.paused !== null) fail('The game is paused.');
  const s = structuredClone(prev);
  const t = current(s);
  if (!t) fail('The game is over.');
  switch (action.type) {
    case 'redraw':
      if (s.phase !== 'pick' || t.giver !== by) fail('Only the clue-giver can swap the card, before the first clue.');
      if (t.redraws >= 3) fail('That was the last swap. Pick one of these.');
      t.card = draw(s, _rand);
      t.redraws++;
      return s;
    case 'clue': {
      if (t.giver !== by) fail('Only the clue-giver gives clues.');
      if (s.phase !== 'pick' && s.phase !== 'clue2') fail('Not the moment for a clue.');
      const first = s.phase === 'pick';
      const problem = clueProblem(action.text, first ? 1 : 2, rules(s), s.used);
      if (problem) fail(problem);
      const clue = action.text.normalize('NFC').trim().replace(/\s+/g, ' ');
      if (first) {
        const card = cardById(t.card)!;
        if (!(Number.isInteger(action.slot) && action.slot! >= 0 && action.slot! < 4)) fail('Choose one of the four colours first.');
        t.target = card.targets[action.slot!];
        t.clue1 = clue;
        s.phase = 'guess1';
      } else {
        t.clue2 = clue;
        s.phase = 'guess2';
      }
      s.used.push(normalClue(clue));
      if (!waiting(s).length) closeGuessing(s, t, now);
      return s;
    }
    case 'pass':
      if (t.giver !== by) fail('Only the clue-giver can pass.');
      if (s.phase !== 'clue2') fail('You can only pass on the second clue.');
      t.passed = true;
      reveal(s, t, now);
      return s;
    case 'guess': {
      if (s.phase !== 'guess1' && s.phase !== 'guess2') fail('Not guessing right now.');
      if (t.giver === by) fail('You gave the clue. Sit tight.');
      const key = keyOf(s, by);
      if (!t.guessers.includes(key)) fail('You sit this one out.');
      if (!isCell(action.cell)) fail('That square is not on the board.');
      const round = s.phase === 'guess1' ? 0 : 1;
      if (t.markers.some((m) => m.key === key && m.round === round)) fail(s.config.mode === 'teams' ? 'Your team has already placed this marker.' : 'Your marker is already down.');
      const there = t.markers.find((m) => m.cell === action.cell);
      if (there && !(s.config.sameSquare && round === 1 && there.key === key && there.round === 0)) fail('Someone is already on that square.');
      t.markers.push({ key, by, round, cell: action.cell, at: now, points: null });
      if (!waiting(s).length) closeGuessing(s, t, now);
      return s;
    }
  }
}

/** Run the clock: if the reveal is due at `now`, move to the next turn. */
export function advance(prev: GameState, now: number, rand: Rand): GameState {
  if (prev.paused !== null || !prev.endsAt || now < prev.endsAt || prev.phase !== 'reveal') return prev;
  const s = structuredClone(prev);
  nextTurn(s, now, rand);
  return s;
}

export function host(prev: GameState, cmd: HostCommand, now: number, rand: Rand): GameState {
  const s = structuredClone(prev);
  const t = current(s);
  if (!t && cmd.type !== 'end') fail('The game is over.');
  switch (cmd.type) {
    case 'pause':
      if (s.paused !== null) fail('Already paused.');
      s.paused = s.endsAt ? Math.max(0, s.endsAt - now) : 0;
      return s;
    case 'resume':
      if (s.paused === null) fail('The game is not paused.');
      if (s.endsAt) s.endsAt = now + s.paused;
      s.paused = null;
      return s;
    case 'next':
      // Move things along: close guessing for absent players, pass for a stuck clue-giver, skip the reveal.
      s.paused = null;
      if (s.phase === 'guess1' || s.phase === 'guess2') closeGuessing(s, t!, now);
      else if (s.phase === 'clue2') { t!.passed = true; reveal(s, t!, now); }
      else if (s.phase === 'reveal') nextTurn(s, now, rand);
      else fail('Waiting on the first clue. Skip the clue-giver instead.');
      return s;
    case 'skip':
      if (s.phase !== 'pick') fail('Skip a clue-giver before their first clue.');
      s.turns.pop();
      nextTurn(s, now, rand);
      return s;
    case 'restart': {
      // A technical do-over: same clue-giver, fresh card, no markers, and the clues become usable again.
      if (s.phase === 'reveal') fail('This turn is already scored.');
      const old = s.turns.pop()!;
      s.used = s.used.filter((c) => c !== normalClue(old.clue1 ?? '') && c !== normalClue(old.clue2 ?? ''));
      startTurn(s, old.giver, now, rand, old.tiebreak);
      return s;
    }
    case 'end':
      if (s.phase === 'over') fail('The game is already over.');
      if (s.phase !== 'reveal') s.turns.pop();
      finish(s, now);
      return s;
  }
}

/** A removed player keeps the points already scored; their future turns and open markers go. */
export function removePlayer(prev: GameState, id: string, now: number, rand: Rand): GameState {
  if (!(id in prev.team)) return prev;
  const s = structuredClone(prev);
  const key = keyOf(s, id);
  s.players = s.players.filter((p) => p !== id);
  delete s.team[id];
  s.queue = s.queue.filter((p, k) => k < s.next || p !== id);
  s.next = Math.min(s.next, s.queue.length);
  const t = current(s);
  if (s.phase === 'over' || !t || s.phase === 'reveal') {
    if (s.players.length < 2 && s.phase !== 'over') finish(s, now);
    return s;
  }
  if (t.giver === id) {
    s.turns.pop();
    nextTurn(s, now, rand);
    return s;
  }
  // In team mode the team keeps its markers while anyone is left on it.
  if (!allKeys(s).includes(key)) {
    t.guessers = t.guessers.filter((k) => k !== key);
    t.markers = t.markers.filter((m) => m.key !== key);
  }
  if (s.players.length < 2) finish(s, now);
  else if ((s.phase === 'guess1' || s.phase === 'guess2') && !waiting(s).length) closeGuessing(s, t, now);
  return s;
}

// ---- Views ------------------------------------------------------------------------------------------------------
// What leaves the server. The card and the target are only ever added to the clue-giver's own message
// until the reveal.

export type PublicTurn = Omit<Turn, 'card' | 'target'> & { card: ColourCard | null; target: number | null };

export interface PublicGame {
  phase: Phase;
  endsAt: number;
  paused: number | null;
  players: string[];
  team: Record<string, number>;
  totalTurns: number;
  turnNo: number;
  giver: string | null;
  upNext: string | null;
  turns: PublicTurn[];
  scores: Record<string, number>;
  waiting: string[];
  tied: string[] | null;
  tiebreaks: number;
  startedAt: number;
  finishedAt: number | null;
}

export function publicView(s: GameState): PublicGame {
  const t = current(s);
  return {
    phase: s.phase, endsAt: s.endsAt, paused: s.paused, players: [...s.players], team: { ...s.team },
    totalTurns: s.queue.length, turnNo: s.next, giver: t?.giver ?? null,
    upNext: s.phase === 'over' ? null : s.queue[s.next] ?? null,
    turns: s.turns.map((x) => {
      const open = x.revealedAt !== null;
      return { ...x, card: open ? cardById(x.card) : null, target: open ? x.target : null, markers: x.markers.map((m) => ({ ...m })), guessers: [...x.guessers] };
    }),
    scores: scores(s), waiting: waiting(s), tied: s.tied, tiebreaks: s.tiebreaks, startedAt: s.startedAt, finishedAt: s.finishedAt,
  };
}

export interface PrivateGame {
  /** Clue-giver only, until the reveal. */
  card: ColourCard | null;
  target: number | null;
}

export function privateView(s: GameState, id: string): PrivateGame {
  const t = current(s);
  if (!t || t.giver !== id || t.revealedAt !== null) return { card: null, target: null };
  return { card: cardById(t.card), target: t.target };
}
