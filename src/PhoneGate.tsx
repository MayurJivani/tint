// The TV board on a phone is cramped; offer the code for a bigger screen first. Tablets (768 px and up) pass.
import { useState } from 'react';
import { go } from './App.tsx';
import { Star } from './art.tsx';
import { hostToken } from './net.ts';
import { Wordmark } from './ui.tsx';

const KEY = 'tint.tvgate';
const passed = () => { try { return sessionStorage.getItem(KEY) === '1'; } catch { return false; } };
// Decided once on open: a live query would remount the TV (and restart its animations) when a window is resized.
const gated = () => matchMedia('(max-width: 700px), (max-height: 500px) and (pointer: coarse)').matches && !passed();

export function PhoneGate({ code, children }: { code: string; children: React.ReactNode }) {
  const [shown, setShown] = useState(gated);
  if (!shown) return children;
  const proceed = () => { try { sessionStorage.setItem(KEY, '1'); } catch { /* private mode */ } setShown(false); };
  return (
    <main className="notice gate grain">
      <Wordmark size="m" />
      <h1 className="display">This screen is made for a TV or laptop</h1>
      <div className="code-sticker" aria-label={`Room code ${code}`}>
        <span className="mono">ROOM CODE</span>
        <b className="big-code">{code}</b>
        <Star className="code-star" />
      </div>
      <p className="sub">Open {location.host} on a laptop or TV, enter code {code}, then press Show the board on this screen.</p>
      <button className="btn primary" onClick={() => go(`/j/${code}`)}>{hostToken(code) ? 'Play and host from this phone' : 'Join as a player'}</button>
      <button className="link" onClick={proceed}>Proceed anyway</button>
    </main>
  );
}
