// Socket, state store and stored credentials. Same shape as Yappy's client.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { io } from 'socket.io-client';
import { EVENTS } from '../shared/events.ts';
import type { StateMsg } from '../shared/protocol.ts';

export const socket = io({ autoConnect: false, transports: ['websocket', 'polling'] });

type Res = { ok: true; [k: string]: any } | { ok: false; error: string; lost?: true };

export async function call(event: string, msg?: unknown): Promise<Res> {
  if (!socket.connected) socket.connect();
  try {
    return await (msg === undefined ? socket.timeout(8000).emitWithAck(event) : socket.timeout(8000).emitWithAck(event, msg));
  } catch {
    return { ok: false, error: 'The server did not answer. Check your connection and try again.', lost: true };
  }
}

let state: StateMsg | null = null;
/** Server time minus local time. Every countdown reads the server's deadline through this. */
let offset = 0;
const subs = new Set<() => void>();
socket.on(EVENTS.state, (m: StateMsg) => {
  offset = m.now - Date.now();
  state = m;
  subs.forEach((f) => f());
});
export const serverNow = () => Date.now() + offset;
export const clearState = () => { state = null; subs.forEach((f) => f()); };
export const useGameState = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => state);

/** Re-run the page's binding (resume, host resume, watch) after every reconnect. */
let binding: (() => Promise<unknown>) | null = null;
export function bindWith(f: () => Promise<unknown>) {
  binding = f;
  if (socket.connected) void f(); else socket.connect();
}
socket.on('connect', () => { void binding?.(); });

const connSubs = new Set<() => void>();
for (const e of ['connect', 'disconnect']) socket.on(e, () => connSubs.forEach((f) => f()));
export const useConnected = () => useSyncExternalStore((f) => { connSubs.add(f); return () => connSubs.delete(f); }, () => socket.connected);

/** Milliseconds left on a server deadline, refreshed a few times a second. */
export function useRemaining(endsAt: number | undefined, paused: number | null | undefined, every = 250) {
  const calc = () => (paused != null ? paused : endsAt ? Math.max(0, endsAt - serverNow()) : 0);
  const [left, setLeft] = useState(calc);
  useEffect(() => {
    setLeft(calc());
    if (paused != null || !endsAt) return;
    const t = setInterval(() => setLeft(calc()), every);
    return () => clearInterval(t);
  }, [endsAt, paused]); // eslint-disable-line react-hooks/exhaustive-deps
  return left;
}

// Only seat tokens, the host key and display preferences are stored. The secret card never is.
const get = (k: string) => { try { return JSON.parse(localStorage.getItem(k) ?? 'null'); } catch { return null; } };
const put = (k: string, v: unknown) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };

export const hostToken = (code: string): string | null => get(`tint.host.${code}`);
export const saveHostToken = (code: string, token: string | null) => put(`tint.host.${code}`, token);
export const seat = (code: string): { token: string; id: string } | null => get(`tint.seat.${code}`);
export const saveSeat = (code: string, s: { token: string; id: string } | null) => put(`tint.seat.${code}`, s);
export const pref = <T>(k: string, d: T): T => get(`tint.${k}`) ?? d;
export const savePref = (k: string, v: unknown) => put(`tint.${k}`, v);

/** A host key arriving in the URL fragment is stored and scrubbed from the address bar. */
export function takeHostKey(code: string) {
  const k = new URLSearchParams(location.hash.slice(1)).get('k');
  if (k) { saveHostToken(code, k); history.replaceState(null, '', location.pathname); }
  return hostToken(code);
}

export const buzz = (ms: number | number[]) => { try { navigator.vibrate?.(ms); } catch { /* unsupported */ } };

/** Futile Club player set by /auth/club/callback, if signed in. */
export const clubPlayer = (): { sub: string; name: string } | null => {
  const v = document.cookie.match(/(?:^|; )tint_club=([^;]+)/)?.[1];
  try { return v ? JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(v.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)))) : null; } catch { return null; }
};
const clubFlag = new URLSearchParams(location.search).get('club');
if (clubFlag) {
  const p = clubPlayer();
  if (clubFlag === 'ok' && p?.name) savePref('name', p.name.slice(0, 14));
  history.replaceState(null, '', location.pathname + location.hash);
}
export const clubError = clubFlag === 'failed' ? 'Futile Club sign-in failed. You can still play without it.' : '';
