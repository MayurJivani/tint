import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRoomCode } from '../src/knock.ts';

const O = 'https://tint.futile.studio';

test('a scanned QR yields a code only from this game\'s join link or a bare code', () => {
  assert.equal(parseRoomCode(`${O}/j/ab12`, O), 'AB12');
  assert.equal(parseRoomCode(` ${O}/j/AB12/ `, O), 'AB12');
  assert.equal(parseRoomCode('xk9q', O), 'XK9Q');
  assert.equal(parseRoomCode('https://evil.example/j/AB12', O), null);
  assert.equal(parseRoomCode(`${O}/tv/AB12`, O), null);
  assert.equal(parseRoomCode(`${O}/j/AB123`, O), null);
  assert.equal(parseRoomCode('WIFI:S:home;T:WPA;P:secret;;', O), null);
  assert.equal(parseRoomCode('AB1', O), null);
  assert.equal(parseRoomCode('', O), null);
});
