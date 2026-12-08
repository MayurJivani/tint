import { useState } from 'react';
import { EVENTS } from '../shared/protocol.ts';
import { Controls, go } from './App.tsx';
import { call, saveHostToken } from './net.ts';
import { sfx } from './sound.ts';
import { Board, Wordmark } from './ui.tsx';

const STEPS = [
  ['01', 'Card', 'The clue-giver gets four colours on their phone and secretly picks one.'],
  ['02', 'One word', '"Espresso." No red, blue or green, no coordinates, nothing in the room.'],
  ['03', 'Guess', 'Everyone else puts a marker on the board. One per square, first come.'],
  ['04', 'Two words', '"Iced latte." Or pass. Then everyone places a second marker.'],
  ['05', 'Reveal', 'Three for the exact square, two inside the frame, one just outside it.'],
] as const;

export function Landing() {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);

  async function create() {
    setBusy(true);
    setError('');
    const r = await call(EVENTS.create);
    setBusy(false);
    if (!r.ok) return setError(r.error);
    saveHostToken(r.code, r.token);
    sfx.join();
    go(`/tv/${r.code}`);
  }

  return (
    <main className="landing">
      <header className="landing-top">
        <a className="studio mono" href="https://futile.studio">FUTILE STUDIO</a>
        <Controls />
      </header>
      <section className="hero">
        <div className="hero-copy">
          <Wordmark size="xl" />
          <p className="wm-note">All four letters are the same grey.</p>
          <p className="tagline">It's all relative.</p>
          <p className="lede">A colour-guessing party game for a TV and everyone's phone. One person describes a colour in a word. Everyone else hunts for it among 480.</p>
          <div className="cta">
            <button className="btn primary" disabled={busy} onClick={create}>Host on this screen</button>
            <form className="code-entry" onSubmit={(e) => { e.preventDefault(); if (clean.length === 4) go(`/j/${clean}`); }}>
              <input className="input code-input mono" inputMode="text" autoCapitalize="characters" autoComplete="off" placeholder="CODE" aria-label="Room code"
                value={clean} onChange={(e) => setCode(e.target.value)} />
              <button className="btn" disabled={clean.length !== 4}>Join</button>
            </form>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          <p className="hint">3 to 10 players. Phones join with a QR code.</p>
        </div>
        <figure className="hero-board">
          <Board coords />
          <figcaption className="plate-cap"><span>Plate I. The board</span><span>480 samples / 30 hues x 16 values / OKLCH, sRGB</span></figcaption>
        </figure>
      </section>
      <section className="steps" aria-label="How a turn goes">
        {STEPS.map(([n, h, t]) => (
          <article key={n}>
            <span className="mono dim">{n}</span>
            <h2>{h}</h2>
            <p>{t}</p>
          </article>
        ))}
      </section>
      <footer className="landing-foot mono">A FUTILE STUDIO GAME. 480 COLOURS, A THOUSAND INTERPRETATIONS.</footer>
    </main>
  );
}
