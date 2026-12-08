// The TV: the shared board. It only ever receives the public view, so it cannot show a live target.
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { BOARD, deltaE } from '../shared/board.ts';
import { THEMES } from '../shared/cards.ts';
import type { PublicTurn } from '../shared/engine.ts';
import { EVENTS, type StateMsg } from '../shared/protocol.ts';
import { Connection, Controls, Notice } from './App.tsx';
import { HostPanel } from './Host.tsx';
import { bindWith, call, hostToken, socket, useGameState, useRemaining } from './net.ts';
import { sfx } from './sound.ts';
import { Board, Count, Icon, Mark, Qr, Readout, Swatch, Wordmark, coord, ease, keyName, lookOf, marksOf, nameOf, plural, spring, standings } from './ui.tsx';

export function Tv({ code }: { code: string }) {
  const state = useGameState();
  const [error, setError] = useState('');
  const [panel, setPanel] = useState(false);
  const [closed, setClosed] = useState(false);

  useEffect(() => {
    const token = hostToken(code);
    bindWith(async () => {
      const r = token ? await call(EVENTS.hostResume, { code, token }) : await call(EVENTS.watch, { code });
      setError(r.ok ? '' : r.error);
    });
    const onClosed = () => setClosed(true);
    socket.on(EVENTS.closed, onClosed);
    return () => { socket.off(EVENTS.closed, onClosed); };
  }, [code]);

  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, select, textarea')) return;
      if (e.key === 'h' || e.key === 'H') setPanel((p) => !p);
      if (e.key === 'f' || e.key === 'F') void fullscreen();
      if (e.key === 'Escape') setPanel(false);
    };
    addEventListener('keydown', f);
    return () => removeEventListener('keydown', f);
  }, []);

  if (closed) return <Notice title="Room closed." body="The host closed this game." />;
  if (error && !state) return <Notice title={error} body="Start a new game from the front page." />;
  if (!state || state.code !== code) return <div className="tv tv-boot"><Wordmark size="l" /></div>;

  const host = state.audience === 'host';
  return (
    <div className="tv">
      <header className="tv-top">
        <Wordmark size="s" />
        <Status state={state} />
        <span className="tv-top-right">
          <span className="tag mono" aria-label={`Room code ${state.code}`}>{state.code}</span>
          <Connection />
          <Controls />
          <button className="icon-btn" aria-label="Full screen (F)" onClick={() => void fullscreen()}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" /></svg>
          </button>
          {host && <button className="icon-btn" aria-label="Host controls (H)" aria-expanded={panel} onClick={() => setPanel(!panel)}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" /><circle cx="16" cy="6" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="18" r="2" /></svg>
          </button>}
        </span>
      </header>
      <Stage state={state} />
      <AnimatePresence>
        {panel && host && (
          <motion.aside className="drawer" initial={{ x: '105%' }} animate={{ x: 0 }} exit={{ x: '105%' }} transition={{ duration: 0.3, ease }} aria-label="Host controls">
            <button className="icon-btn drawer-close" aria-label="Close host controls" onClick={() => setPanel(false)}><Icon name="close" /></button>
            <HostPanel state={state} />
          </motion.aside>
        )}
      </AnimatePresence>
      {host && !panel && (!state.game || state.game.phase === 'over') && <p className="tv-hint mono">H: HOST CONTROLS / F: FULL SCREEN</p>}
    </div>
  );
}

async function fullscreen() {
  try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); } catch { /* not allowed */ }
}

function Status({ state }: { state: StateMsg }) {
  const g = state.game;
  if (!g || g.phase === 'over') return null;
  const t = g.turns.at(-1)!;
  return (
    <span className="tv-status mono">
      {t.tiebreak ? `TIE-BREAK ${g.tiebreaks}` : `TURN ${String(g.turnNo).padStart(2, '0')} / ${String(g.totalTurns).padStart(2, '0')}`}
      {g.paused !== null && <b className="tag warn">PAUSED</b>}
    </span>
  );
}

function Stage({ state }: { state: StateMsg }) {
  const g = state.game;
  useCues(state);
  if (!g) return <Lobby state={state} />;
  if (g.phase === 'over') return <Over state={state} />;
  return <Play state={state} />;
}

/** Sounds on the TV only, keyed off changes in the public state. */
function useCues(state: StateMsg) {
  const g = state.game;
  const t = g?.turns.at(-1);
  const prev = useRef({ players: state.players.length, markers: 0, phase: '', turns: 0 });
  useEffect(() => {
    const loud = state.config.sound && state.audience !== 'player';
    const p = prev.current;
    const markers = t?.markers.length ?? 0;
    if (loud) {
      if (state.players.length > p.players) sfx.join();
      if (g && markers > p.markers && g.turns.length === p.turns) sfx.place();
      if (g && g.phase !== p.phase) {
        if (g.phase === 'guess1' || g.phase === 'guess2') sfx.clue();
        if (g.phase === 'reveal') sfx.reveal();
        if (g.phase === 'over') sfx.victory();
      }
    }
    prev.current = { players: state.players.length, markers, phase: g?.phase ?? '', turns: g?.turns.length ?? 0 };
  });
}

// ---- Lobby ------------------------------------------------------------------------------------------------------

function Lobby({ state }: { state: StateMsg }) {
  const url = `${location.origin}/j/${state.code}`;
  const n = state.players.length;
  const teams = state.config.mode === 'teams';
  const last = state.history[0];
  return (
    <main className="lobby">
      <section className="lobby-join">
        <p className="kicker mono">JOIN ON YOUR PHONE</p>
        <div className="join-box">
          <div className="qr-card"><Qr url={url} /></div>
          <div>
            <p className="label">SCAN, OR OPEN</p>
            <p className="join-url mono">{location.host}/j</p>
            <p className="label">AND ENTER</p>
            <p className="big-code mono">{state.code}</p>
          </div>
        </div>
        <p className="sub">{n < 3 ? `${plural(3 - n, 'more player')} to start.` : `${n} in. Host: press H, then start.`} {teams ? 'Teams mode.' : ''}</p>
        {last && <p className="label">LAST GAME: {last.winner}</p>}
      </section>
      <section className="lobby-right">
        <Board coords={state.config.coords} className="lobby-board" />
        <ul className={`roster${teams ? ' teams' : ''}`} aria-live="polite">
          <AnimatePresence>
            {(teams ? [...state.players].sort((a, b) => a.team - b.team) : state.players).map((p) => (
              <motion.li key={p.id} layout initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={spring} className={p.online ? '' : 'off'}>
                <Mark look={lookOf(state, p.id)} size={34} />
                <span className="r-name">{p.name}</span>
                {teams && <span className="tag mono">{state.config.teams[p.team]?.name}</span>}
                {!p.online && <span className="tag warn mono">OFFLINE</span>}
              </motion.li>
            ))}
          </AnimatePresence>
          {Array.from({ length: Math.max(0, 3 - n) }, (_, k) => <li key={`e${k}`} className="empty"><span className="slot" /> <span className="dim">Waiting</span></li>)}
        </ul>
      </section>
    </main>
  );
}

// ---- Play ---------------------------------------------------------------------------------------------------------

function Play({ state }: { state: StateMsg }) {
  const g = state.game!;
  const t = g.turns.at(-1)!;
  const revealed = g.phase === 'reveal';
  return (
    <main className={`play phase-${g.phase}`}>
      <section className="play-board">
        <div className="tv-board">
          <Board marks={marksOf(state, t.markers)} target={revealed ? t.target : null} frame={revealed} coords={state.config.coords} labelPoints={revealed} />
          <p className="plate-cap"><span>Plate {String(g.turnNo).padStart(2, '0')}{t.clue1 ? `. “${t.clue1}”` : ''}</span><span>{revealed ? `Target ${coord(t.target!)}, frame 3 x 3` : '480 samples / target withheld'}</span></p>
        </div>
      </section>
      <aside className="rail">
        <Clue state={state} turn={t} />
        <Progress state={state} turn={t} />
        <Scores state={state} />
        {g.upNext && !revealed && <p className="label">NEXT CLUE-GIVER: {nameOf(state, g.upNext)}</p>}
      </aside>
      <AnimatePresence>{revealed && <RevealCard key={g.turns.length} state={state} turn={t} />}</AnimatePresence>
    </main>
  );
}

function Clue({ state, turn: t }: { state: StateMsg; turn: PublicTurn }) {
  const g = state.game!;
  const giver = lookOf(state, t.giver);
  const say: Record<string, string> = {
    pick: 'is choosing a colour',
    guess1: 'gave the first clue',
    clue2: 'is thinking of two words',
    guess2: 'gave the second clue',
    reveal: t.passed ? 'passed on the second clue' : 'gave two clues',
  };
  return (
    <section className="clue-card">
      <div className="giver">
        <Mark look={giver} size={40} />
        <div>
          <p className="giver-name">{giver.name}</p>
          <p className="label">{say[g.phase]}</p>
        </div>
      </div>
      <div className="clues">
        <AnimatePresence mode="popLayout">
          {t.clue1 ? (
            <motion.p key="c1" className="clue one" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease }}>
              <span className="mono dim">1</span>{t.clue1}
            </motion.p>
          ) : (
            <motion.p key="wait" className="clue waiting" exit={{ opacity: 0 }}><span className="mono dim">1</span><span className="dots" aria-label="waiting">···</span></motion.p>
          )}
          {t.clue2 && (
            <motion.p key="c2" className="clue two" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease }}>
              <span className="mono dim">2</span>{t.clue2}
            </motion.p>
          )}
          {g.phase === 'clue2' && <motion.p key="w2" className="clue waiting" exit={{ opacity: 0 }}><span className="mono dim">2</span><span className="dots">···</span></motion.p>}
          {t.passed && <p key="pass" className="clue passed"><span className="mono dim">2</span>passed</p>}
        </AnimatePresence>
      </div>
    </section>
  );
}

function Progress({ state, turn: t }: { state: StateMsg; turn: PublicTurn }) {
  const g = state.game!;
  if (g.phase !== 'guess1' && g.phase !== 'guess2') return null;
  const round = g.phase === 'guess1' ? 0 : 1;
  const done = t.guessers.length - g.waiting.length;
  return (
    <section className="progress">
      <p className="label">{round ? 'SECOND' : 'FIRST'} GUESSES <b className="mono">{done}/{t.guessers.length}</b></p>
      <ul className="who">
        {t.guessers.map((k) => {
          const m = t.markers.find((x) => x.key === k && x.round === round);
          return (
            <li key={k} className={m ? 'in' : ''}>
              <Mark look={lookOf(state, k)} size={26} />
              <span>{keyName(state, k)}</span>
              <span className="mono dim">{m ? coord(m.cell) : '...'}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Scores({ state }: { state: StateMsg }) {
  const rows = standings(state);
  return (
    <section className="scores">
      <p className="label">SCORES</p>
      <ol>
        {rows.map((r, k) => (
          <motion.li key={r.key} layout transition={spring}>
            <span className="mono dim">{k + 1}</span>
            <Mark look={r.look} size={24} />
            <span className="s-name">{r.look.name}</span>
            <b className="mono"><Count to={r.score} /></b>
          </motion.li>
        ))}
      </ol>
    </section>
  );
}

function RevealCard({ state, turn: t }: { state: StateMsg; turn: PublicTurn }) {
  const g = state.game!;
  const left = useRemaining(g.endsAt, g.paused, 500);
  const target = t.target!;
  const byKey = new Map<string, number>();
  for (const m of t.markers) byKey.set(m.key, (byKey.get(m.key) ?? 0) + (m.points ?? 0));
  const rows = [...byKey].sort((a, b) => b[1] - a[1]);
  return (
    <motion.section className="reveal-card" initial={{ opacity: 0, x: 40 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.5, ease, delay: 1 }} aria-live="polite">
      <div className="sample" style={{ background: BOARD[target].hex }}>
        <span className="mono">{coord(target)}</span>
        <span className="mono">{BOARD[target].hex}</span>
      </div>
      <Readout i={target} />
      <p className="label">"{t.clue1}"{t.clue2 ? ` then "${t.clue2}"` : ''}</p>
      <ul className="tally">
        {rows.map(([k, p]) => (
          <li key={k}><Mark look={lookOf(state, k)} size={24} /><span>{keyName(state, k)}</span><b className="mono">+{p}</b></li>
        ))}
        <li className="giver-row"><Mark look={lookOf(state, t.giverKey)} size={24} /><span>{keyName(state, t.giverKey)} <span className="dim">(clue)</span></span><b className="mono">+{t.giverPoints}</b></li>
      </ul>
      {t.card && <p className="label">CARD {t.card.id} / {THEMES[t.card.theme].name.toUpperCase()}</p>}
      <div className="card-row">{t.card?.targets.map((i) => <span key={i} className={i === target ? 'on' : ''}><Swatch i={i} /></span>)}</div>
      {g.paused === null && <p className="label">NEXT TURN IN {Math.ceil(left / 1000)}</p>}
    </motion.section>
  );
}

// ---- The end ----------------------------------------------------------------------------------------------------

export function recap(state: StateMsg) {
  const g = state.game!;
  const scored = g.turns.filter((t) => t.target !== null);
  const all = scored.flatMap((t) => t.markers.map((m) => ({ m, t, d: deltaE(m.cell, t.target!) })));
  const best = [...all].sort((a, b) => (b.m.points ?? 0) - (a.m.points ?? 0) || a.d - b.d)[0];
  const avg = new Map<string, number[]>();
  for (const x of all) avg.set(x.m.key, [...(avg.get(x.m.key) ?? []), x.d]);
  const closest = [...avg].map(([k, ds]) => [k, ds.reduce((a, b) => a + b, 0) / ds.length] as const).sort((a, b) => a[1] - b[1])[0];
  const clueBy = scored.filter((t) => !t.tiebreak && t.giverPoints).sort((a, b) => (b.giverPoints ?? 0) - (a.giverPoints ?? 0))[0];
  const wild = [...all].sort((a, b) => b.d - a.d)[0];
  return { best, closest, clueBy, wild };
}

function Over({ state }: { state: StateMsg }) {
  const rows = standings(state);
  const top = rows[0]?.score ?? 0;
  const winners = rows.filter((r) => r.score === top);
  const r = recap(state);
  return (
    <main className="over">
      <section className="over-win">
        <motion.h1 className="win-name" initial={{ opacity: 0, letterSpacing: '0.3em' }} animate={{ opacity: 1, letterSpacing: '-0.02em' }} transition={{ duration: 1.1, ease }}>
          {winners.map((x) => x.look.name).join(' & ')}
        </motion.h1>
        <p className="win-line">{winners.length > 1 ? 'share the sharpest eye in the room.' : 'has the sharpest eye in the room.'}</p>
        <ol className="final">
          {rows.map((x, k) => (
            <motion.li key={x.key} initial={{ opacity: 0, x: -20 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.6 + k * 0.08, ...spring }} className={x.score === top ? 'top' : ''}>
              <span className="mono dim">{k + 1}</span><Mark look={x.look} size={32} /><span>{x.look.name}</span><b className="mono"><Count to={x.score} ms={1500} /></b>
            </motion.li>
          ))}
        </ol>
        {state.audience !== 'player' && <p className="hint">Host: rematch or back to the lobby from the controls (H).</p>}
      </section>
      <section className="over-recap">
        <h2 className="label">MATCH NOTES</h2>
        <ul className="notes">
          {r.best && <Note label="BEST GUESS" i={r.best.m.cell} target={r.best.t.target!}>{keyName(state, r.best.m.key)} on "{r.best.m.round ? r.best.t.clue2 : r.best.t.clue1}", {r.best.m.points ? `+${r.best.m.points}` : 'no points'}</Note>}
          {r.closest && <li><span className="label">CLOSEST ON AVERAGE</span><p><b>{keyName(state, r.closest[0])}</b>, {Math.round(r.closest[1] * 100)} units of colour off per guess</p></li>}
          {r.clueBy && <Note label="BEST CLUE" i={r.clueBy.target!} target={r.clueBy.target!}>"{r.clueBy.clue1}" by {nameOf(state, r.clueBy.giver)}, {plural(r.clueBy.giverPoints ?? 0, 'point')}</Note>}
          {r.wild && <Note label="WILDEST INTERPRETATION" i={r.wild.m.cell} target={r.wild.t.target!}>{keyName(state, r.wild.m.key)} read "{r.wild.m.round ? r.wild.t.clue2 : r.wild.t.clue1}" as this</Note>}
        </ul>
        <h2 className="label">EVERY TARGET</h2>
        <ul className="targets">
          {state.game!.turns.filter((t) => t.target !== null).map((t, k) => (
            <li key={k} title={`${t.clue1}${t.clue2 ? ` / ${t.clue2}` : ''}`}><i style={{ background: BOARD[t.target!].hex }} /><span>{t.clue1}</span></li>
          ))}
        </ul>
      </section>
    </main>
  );
}

function Note({ label, i, target, children }: { label: string; i: number; target: number; children: React.ReactNode }) {
  return (
    <li>
      <span className="label">{label}</span>
      <div className="pair"><i style={{ background: BOARD[i].hex }} title={coord(i)} />{i !== target && <i style={{ background: BOARD[target].hex }} title={coord(target)} />}</div>
      <p>{children}</p>
    </li>
  );
}
