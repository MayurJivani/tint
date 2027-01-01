// Room-only game (SSO.md case 3): the Club player lives in a cookie the join screen reads to fill the name in.
// A second, httpOnly cookie carries the sub signed by this server; only that one may reclaim a seat.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { STATE_COOKIE, type createClubSso } from './club-sso.js';

export const CLUB_COOKIE = 'tint_club';
export const CLUB_ID_COOKIE = 'tint_club_id';
const RETURN_COOKIE = 'tint_club_return';
const MAX_AGE = 30 * 86400;
// shortcut: random per boot, signed cookies die on restart; set CLUB_COOKIE_SECRET to keep them
const SECRET = process.env.CLUB_COOKIE_SECRET || randomBytes(32);
const mac = (v: string) => createHmac('sha256', SECRET).update(v).digest('base64url');

/** `payload.hmac`, the payload holding the sub club.finish() verified and an expiry. */
export function signSub(sub: string, now = Date.now()) {
  const v = Buffer.from(JSON.stringify({ sub, exp: now + MAX_AGE * 1000 })).toString('base64url');
  return `${v}.${mac(v)}`;
}

/** The Club sub from a Cookie header, only if this server signed it and it has not expired. */
export function verifiedSub(header: string | undefined): string | null {
  const [v, m] = cookieIn(header, CLUB_ID_COOKIE)?.split('.') ?? [];
  if (!v || !m) return null;
  const want = Buffer.from(mac(v));
  const got = Buffer.from(m);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const { sub, exp } = JSON.parse(Buffer.from(v, 'base64url').toString());
    return typeof sub === 'string' && sub && exp > Date.now() ? sub : null;
  } catch { return null; }
}

// Only the front page or a join link survives the round trip, so the return cannot become an open redirect.
const back = (p: unknown) => (typeof p === 'string' && /^\/j\/[A-Za-z0-9]{4}$/.test(p) ? p : '/');

const cookieIn = (header: string | undefined, name: string) =>
  (header ?? '').split(';').map((c) => c.trim().split('=')).find(([k]) => k === name)?.[1];
const cookie = (req: IncomingMessage, name: string) => cookieIn(req.headers.cookie, name);

/** Handles /auth/club/start and /auth/club/callback; returns false for any other path. */
export function clubAuth(club: ReturnType<typeof createClubSso>) {
  const secure = club.callback.startsWith('https:') ? '; Secure' : '';
  const set = (name: string, value: string, path: string, maxAge: number, httpOnly = true) =>
    `${name}=${value}; Path=${path}; Max-Age=${maxAge}; SameSite=Lax${secure}${httpOnly ? '; HttpOnly' : ''}`;
  const clear = [set(STATE_COOKIE, '', '/auth/club', 0), set(RETURN_COOKIE, '', '/auth/club', 0)];

  return async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://local');
    if (url.pathname === '/auth/club/start') {
      const { url: to, state } = club.start();
      res.writeHead(302, { location: to, 'set-cookie': [set(STATE_COOKIE, state, '/auth/club', 600), set(RETURN_COOKIE, back(url.searchParams.get('return')), '/auth/club', 600)] }).end();
      return true;
    }
    if (url.pathname !== '/auth/club/callback') return false;
    const to = back(cookie(req, RETURN_COOKIE));
    try {
      const p = await club.finish(Object.fromEntries(url.searchParams), cookie(req, STATE_COOKIE));
      const value = Buffer.from(JSON.stringify({ sub: p.sub, name: p.name ?? '' })).toString('base64url');
      res.writeHead(302, { location: `${to}?club=ok`, 'set-cookie': [...clear, set(CLUB_COOKIE, value, '/', MAX_AGE, false), set(CLUB_ID_COOKIE, signSub(p.sub), '/', MAX_AGE)] }).end();
    } catch (e) {
      console.warn('club sign-in failed:', (e as Error).message);
      res.writeHead(302, { location: `${to}?club=failed`, 'set-cookie': clear }).end();
    }
    return true;
  };
}
