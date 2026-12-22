// Room-only game (SSO.md case 3): the Club player lives in a cookie the join screen reads to fill the name in.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { STATE_COOKIE, type createClubSso } from './club-sso.js';

export const CLUB_COOKIE = 'tint_club';
const RETURN_COOKIE = 'tint_club_return';
// Only the front page or a join link survives the round trip, so the return cannot become an open redirect.
const back = (p: unknown) => (typeof p === 'string' && /^\/j\/[A-Za-z0-9]{4}$/.test(p) ? p : '/');

const cookie = (req: IncomingMessage, name: string) =>
  (req.headers.cookie ?? '').split(';').map((c) => c.trim().split('=')).find(([k]) => k === name)?.[1];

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
      res.writeHead(302, { location: `${to}?club=ok`, 'set-cookie': [...clear, set(CLUB_COOKIE, value, '/', 30 * 86400, false)] }).end();
    } catch (e) {
      console.warn('club sign-in failed:', (e as Error).message);
      res.writeHead(302, { location: `${to}?club=failed`, 'set-cookie': clear }).end();
    }
    return true;
  };
}
