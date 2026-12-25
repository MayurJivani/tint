import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BOARD, CELLS, COLS, ROWS, cellById, deltaE, guessPoints, inFrame, steps } from '../shared/board.ts';
import { CARDS, THEMES, cardColours } from '../shared/cards.ts';

test('the board is exactly 30 x 16 = 480 cells with unique ids, coordinates and colours', () => {
  assert.equal(COLS, 30);
  assert.equal(ROWS, 16);
  assert.equal(BOARD.length, 480);
  assert.equal(CELLS, 480);
  assert.equal(new Set(BOARD.map((c) => c.id)).size, 480);
  assert.equal(new Set(BOARD.map((c) => `${c.row},${c.col}`)).size, 480);
  assert.equal(new Set(BOARD.map((c) => c.hex)).size, 480);
  for (const c of BOARD) {
    assert.match(c.hex, /^#[0-9A-F]{6}$/);
    assert.equal(c.i, c.row * COLS + c.col);
    assert.equal(cellById(c.id), c, 'coordinate maps back to the same cell and colour');
  }
  assert.equal(BOARD[0].id, 'A1');
  assert.equal(BOARD[479].id, 'P30');
});

test('the board is the same on every load (no randomness)', async () => {
  const again = await import(`../shared/board.ts?again=${Date.now()}`);
  assert.deepEqual(again.BOARD.map((c: { hex: string }) => c.hex), BOARD.map((c) => c.hex));
});

test('neighbouring squares differ visibly; the palette covers hues, pastels, darks and greys', () => {
  const ds: number[] = [];
  for (const c of BOARD) {
    if (c.col + 1 < COLS) ds.push(deltaE(c.i, c.i + 1));
    if (c.row + 1 < ROWS) ds.push(deltaE(c.i, c.i + COLS));
  }
  assert.ok(Math.min(...ds) > 0.005, `closest neighbours ${Math.min(...ds)}`);
  assert.ok(ds.filter((d) => d < 0.02).length / ds.length < 0.06, 'nearly every neighbour pair is clearly distinct');
  const L = BOARD.map((c) => c.lab[0]);
  assert.ok(Math.max(...L) > 0.9 && Math.min(...L) < 0.3, 'from near white to near black');
  const greys = BOARD.filter((c) => Math.hypot(c.lab[1], c.lab[2]) < 0.025);
  assert.ok(greys.length >= 24, 'a column of greys');
  const hueBins = new Set(BOARD.filter((c) => Math.hypot(c.lab[1], c.lab[2]) > 0.08).map((c) => Math.floor(((Math.atan2(c.lab[2], c.lab[1]) * 180) / Math.PI + 360) % 360 / 30)));
  assert.equal(hueBins.size, 12, 'saturated colours in every 30 degree slice of the hue wheel');
});

test('scoring geometry: exact 3, frame 2, ring 1, beyond 0, on real grid coordinates', () => {
  const t = cellById('H15')!.i;
  assert.equal(guessPoints(t, t), 3);
  for (const id of ['G14', 'G15', 'G16', 'H14', 'H16', 'I14', 'I15', 'I16']) assert.equal(guessPoints(cellById(id)!.i, t), 2, id);
  for (const id of ['F13', 'F17', 'J13', 'J17', 'F15', 'H13', 'H17', 'J15']) assert.equal(guessPoints(cellById(id)!.i, t), 1, id);
  for (const id of ['E15', 'H12', 'H18', 'K15', 'A1']) assert.equal(guessPoints(cellById(id)!.i, t), 0, id);
  assert.equal([...BOARD].filter((c) => inFrame(c.i, t)).length, 9);
  assert.equal([...BOARD].filter((c) => guessPoints(c.i, t) === 1).length, 16);
  // No wrap-around at the edges: column 30 is not next to column 1.
  assert.equal(steps(cellById('A1')!.i, cellById('A30')!.i), 29);
  const corner = cellById('A1')!.i;
  assert.equal([...BOARD].filter((c) => inFrame(c.i, corner)).length, 4, 'the frame is clipped at the corner');
});

test('the card deck: original, four distinct board cells per card, spread apart', () => {
  assert.ok(CARDS.length >= 100);
  assert.equal(new Set(CARDS.map((c) => c.id)).size, CARDS.length);
  for (const c of CARDS) {
    assert.equal(new Set(c.targets).size, 4, c.id);
    for (const t of c.targets) assert.ok(Number.isInteger(t) && t >= 0 && t < 480);
    assert.deepEqual(cardColours(c).map((x) => x.hex), c.targets.map((t) => BOARD[t].hex));
    for (const a of c.targets) for (const b of c.targets) if (a !== b) assert.ok(steps(a, b) >= 3, `${c.id} targets overlap frames`);
  }
});

test('the card deck has no duplicate or near-duplicate cards, and difficulty follows the theme', () => {
  assert.ok(CARDS.length >= 200);
  for (const [k, a] of CARDS.entries()) {
    assert.equal(a.difficulty, THEMES[a.theme].difficulty, a.id);
    for (const b of CARDS.slice(k + 1)) {
      const shared = a.targets.filter((t) => b.targets.includes(t)).length;
      assert.ok(shared < 3, `${a.id} and ${b.id} share ${shared} targets`);
    }
  }
});
