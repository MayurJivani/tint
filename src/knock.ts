// Join by sound (Knock, vendored from Chorusify) and by QR. Both hand us untrusted text: shape-check it.
import { broadcast, listen } from './vendor/knock/index.js';

// Tones from 18kHz, above almost everyone's hearing. Firefox resamples the mic to 32kHz and cannot hear them.
const CONFIG = { baseHz: 18000, spacingHz: 125, syncHz: 19125, symbolMs: 30, syncSymbols: 3 };
const VOLUME = 0.2;
const CODE = /^[A-Z0-9]{4}$/;

/** Must be called from a user gesture, or the browser will not start the AudioContext. */
export async function announceRoom(code: string) {
  return broadcast(code.toUpperCase(), { ...CONFIG, volume: VOLUME });
}

/** onCode may fire more than once: the host repeats its frame. */
export async function listenForRoom(onCode: (code: string) => void) {
  return listen((bytes) => {
    const text = new TextDecoder().decode(bytes).trim().toUpperCase();
    if (CODE.test(text)) onCode(text);
  }, CONFIG);
}

/** A room code from a scanned QR: this game's own join link or a bare code. Anything else is null. */
export function parseRoomCode(raw: string, origin: string): string | null {
  const text = raw.trim();
  if (CODE.test(text.toUpperCase())) return text.toUpperCase();
  let url: URL;
  try { url = new URL(text); } catch { return null; }
  if (url.origin !== origin) return null;
  const m = url.pathname.match(/^\/j\/([A-Za-z0-9]{4})\/?$/);
  return m ? m[1].toUpperCase() : null;
}
