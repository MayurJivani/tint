import { useState } from 'react';
import { COLS, guessPoints } from '../shared/board.ts';
import { EVENTS } from '../shared/protocol.ts';
import { Controls, go } from './App.tsx';
import { Arrow, Brush, Reg, Scribble, Star, StarLine, Ticker, Window } from './art.tsx';
import { JoinBy } from './JoinBy.tsx';
import { call, clubError, saveHostToken } from './net.ts';
import { sfx } from './sound.ts';
import { Board, Chip, ClubChip, Wordmark, type BoardMark } from './ui.tsx';

const STEPS = [
  ['01', 'Card', 'The clue-giver gets four colours on their phone and secretly picks one.'],
  ['02', 'One word', '"Espresso." No red, blue or green, no coordinates, nothing in the room.'],
  ['03', 'Guess', 'Everyone else puts a marker on the board. One per square, first come.'],
  ['04', 'Two words', '"Iced latte." Or pass. Then everyone places a second marker.'],
  ['05', 'Reveal', 'Three for the exact square, two inside the frame, one just outside it.'],
] as const;

// A finished turn on the real board, scored by the real rules: the front page shows the game, not a picture of it.
const at = (row: number, col: number) => row * COLS + col;
const TARGET = at(6, 13);
const DEMO: BoardMark[] = ([
  ['a', at(5, 12), 0, { ink: 7, shape: 'circle', letter: 'M', name: 'Mo' }],
  ['b', at(7, 15), 0, { ink: 3, shape: 'star', letter: 'J', name: 'Jo' }],
  ['c', at(9, 21), 0, { ink: 0, shape: 'square', letter: 'K', name: 'Kit' }],
  ['a', at(6, 14), 1, { ink: 7, shape: 'circle', letter: 'M', name: 'Mo' }],
] as const).map(([key, cell, round, look]) => ({ marker: { key, cell, round, points: guessPoints(cell, TARGET) }, look }));

export function Landing() {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(clubError);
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
    <main className="landing grain">
      <header className="landing-top">
        <a className="studio" href="https://futile.studio">FUTILE STUDIO<Star className="studio-star" /></a>
        <span className="mono dim landing-issue">VOL. 01 / THE COLOUR ARCHIVE / 480 SAMPLES</span>
        <Controls />
      </header>
      <section className="hero">
        <div className="hero-copy">
          <p className="hand hero-hand">a colour-guessing party game</p>
          <div className="hero-mark"><Wordmark size="xl" /><Star className="hero-star" /></div>
          <h1 className="display hero-h">Everyone sees it <span className="pink">differently.</span><Brush className="hero-brush" /></h1>
          <p className="lede">A colour-guessing game about terrible descriptions, questionable interpretations and surprisingly strong opinions.</p>
          <div className="cta">
            <button className="btn primary big" disabled={busy} onClick={create}>Create room</button>
            <form className="code-entry" onSubmit={(e) => { e.preventDefault(); if (clean.length === 4) go(`/j/${clean}`); }}>
              <input className="input code-input mono" inputMode="text" autoCapitalize="characters" autoComplete="off" placeholder="CODE" aria-label="Room code"
                value={clean} onChange={(e) => setCode(e.target.value)} />
              <button className="btn big" disabled={clean.length !== 4}>Join room</button>
            </form>
          </div>
          <JoinBy onCode={(c) => go(`/j/${c}`)} />
          <ClubChip />
          {error && <p className="error" role="alert">{error}</p>}
          <p className="mono dim hero-meta">3 TO 10 PLAYERS / ONE TV / EVERYONE'S PHONE</p>
        </div>
        <div className="hero-art">
          <Window title="tint_archive_480.board" className="hero-window">
            <Board coords marks={DEMO} target={TARGET} frame labelPoints />
          </Window>
          <Chip i={TARGET} label="“Lagoon”" className="hero-chip c1" />
          <Chip i={at(2, 3)} label="“Peach”" className="hero-chip c2" />
          <Chip i={at(11, 25)} label="“Jam”" className="hero-chip c3" />
          <p className="hand hero-note">the target.<br />obviously.<Arrow className="hero-arrow" /></p>
          <StarLine className="deco d1" />
          <Scribble className="deco d2" />
          <Reg className="deco d3" />
        </div>
      </section>
      <Ticker words={['480 colours. Zero agreement.', 'Colour is subjective.', 'Pick your shade.', 'Not everyone sees it the same way.']} />
      <section className="steps" aria-label="How a turn goes">
        {STEPS.map(([n, h, t]) => (
          <article key={n}>
            <span className="step-n">{n}</span>
            <h2>{h}</h2>
            <p>{t}</p>
          </article>
        ))}
      </section>
      <footer className="landing-foot mono"><span>A FUTILE STUDIO GAME.</span><span className="hand">480 colours. infinite opinions. absolutely no agreement.</span></footer>
    </main>
  );
}
