import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer, type AddressInfo } from 'node:net';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const port = await new Promise<number>((r) => { const s = createServer().listen(0, () => { const p = (s.address() as AddressInfo).port; s.close(() => r(p)); }); });
const proc = spawn(process.execPath, ['server/index.ts'], {
  env: { ...process.env, NODE_ENV: 'production', PORT: String(port), SESSION_STORE: join(mkdtempSync(join(tmpdir(), 'tint-http-')), 's.db') },
  stdio: ['ignore', 'pipe', 'inherit'],
});
after(() => proc.kill());
await new Promise<void>((r) => proc.stdout!.on('data', (d) => { if (String(d).includes('tint server on')) r(); }));
const base = `http://127.0.0.1:${port}`;

test('a missing file is a 404 with the security headers, never the app page', async () => {
  const r = await fetch(`${base}/assets/index-gone.js`);
  assert.equal(r.status, 404);
  assert.match(r.headers.get('content-type')!, /text\/plain/);
  assert.match(r.headers.get('content-security-policy')!, /default-src 'self'/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
});

test('a room link without a file extension still gets the app page', async () => {
  const r = await fetch(`${base}/j/ABCD`);
  assert.notEqual(r.status, 404);
});

test('a path that climbs out of dist is not served', async () => {
  const r = await fetch(`${base}/..%2fpackage.json`);
  assert.equal(r.status, 404);
});
