import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { createClubSso } from '../server/club-sso.js';
import { CLUB_COOKIE, CLUB_ID_COOKIE, clubAuth, verifiedSub } from '../server/club.ts';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1' };
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = (nonce: string) => {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: 'EdDSA', kid: 'k1' })}.${b64({ iss: 'https://club.futile.studio', aud: 'tint', sub: 'u-1', email: 'a@b.c', name: 'Iris', nonce, iat: now, exp: now + 120, jti: randomUUID() })}`;
  return `${body}.${sign(null, Buffer.from(body), privateKey).toString('base64url')}`;
};

const handle = clubAuth(createClubSso({ client: 'tint', publicUrl: 'http://localhost:5199', fetchKeys: async () => ({ keys: [jwk] }) }));
const http = createServer(async (req, res) => { if (!(await handle(req, res))) res.writeHead(404).end(); });
await new Promise<void>((r) => http.listen(0, r));
after(() => http.close());
const base = `http://localhost:${(http.address() as AddressInfo).port}`;
const get = (path: string, cookie = '') => fetch(base + path, { redirect: 'manual', headers: { cookie } });
const state = 's'.repeat(24);
const callback = (cookie: string) => get(`/auth/club/callback?state=${state}&token=${token(state)}`, cookie);

test('start sets the state cookie and redirects to Club', async () => {
  const r = await get('/auth/club/start?return=/j/ABCD');
  const loc = new URL(r.headers.get('location')!);
  assert.equal(loc.origin + loc.pathname, 'https://club.futile.studio/sso/authorize');
  assert.equal(loc.searchParams.get('redirect_uri'), 'http://localhost:5199/auth/club/callback');
  assert.match(r.headers.get('set-cookie')!, new RegExp(`club_sso_state=${loc.searchParams.get('state')}; Path=/auth/club;.*HttpOnly`));
});

test('callback keeps the Club player and returns to the join link it started from', async () => {
  const r = await callback(`club_sso_state=${state}; tint_club_return=/j/ABCD`);
  assert.equal(r.headers.get('location'), '/j/ABCD?club=ok');
  const v = r.headers.getSetCookie().find((c) => c.startsWith(`${CLUB_COOKIE}=`))!.split(';')[0].split('=')[1];
  assert.deepEqual(JSON.parse(Buffer.from(v, 'base64url').toString()), { sub: 'u-1', name: 'Iris' });
  const signed = r.headers.getSetCookie().find((c) => c.startsWith(`${CLUB_ID_COOKIE}=`))!;
  assert.match(signed, /HttpOnly/, 'the signed sub is not readable by the page');
  const id = signed.split(';')[0];
  assert.equal(verifiedSub(id), 'u-1');
  assert.equal(verifiedSub(`${CLUB_COOKIE}=${v}`), null, 'the readable cookie is never trusted');
  assert.equal(verifiedSub(`${id.slice(0, -1)}${id.endsWith('A') ? 'B' : 'A'}`), null, 'a forged signature fails');
  assert.equal((await callback(`club_sso_state=${state}; tint_club_return=//evil.com`)).headers.get('location'), '/?club=ok');
});

test('callback rejects a state that does not match the cookie', async () => {
  const r = await callback(`club_sso_state=${'x'.repeat(24)}`);
  assert.equal(r.headers.get('location'), '/?club=failed');
  assert.ok(!r.headers.getSetCookie().some((c) => c.startsWith(`${CLUB_COOKIE}=`)));
});

test('other paths fall through', async () => {
  assert.equal((await get('/')).status, 404);
});
