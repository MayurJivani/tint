// The TV: the shared board. It only ever receives the public view, so it cannot show a live target.
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { BOARD, deltaE } from '../shared/board.ts';
import { THEMES } from '../shared/cards.ts';
import { cluesEach } from '../shared/config.ts';
import { keyOf, startProblem, type PublicTurn } from '../shared/engine.ts';
import { EVENTS, type StateMsg } from '../shared/protocol.ts';
import { Connection, Controls, Notice } from './App.tsx';
import { Brush, Burst, Reg, Scribble, Star, StarLine } from './art.tsx';
import { HostPanel } from './Host.tsx';
import { AnnounceButton } from './JoinBy.tsx';
import { bindWith, call, hostToken, socket, useGameState, useRemaining } from './net.ts';
import { sfx } from './sound.ts';
import { Board, Chip, Count, Icon, Mark, Qr, Readout, Wordmark, coord, ease, keyName, lookOf, marksOf, nameOf, plural, spring, standings } from './ui.tsx';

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

  const isHost = state?.code === code && state.audience === 'host';
  useEffect(() => {
    const fp = window.FutileParty;
    if (!isHost || !fp?.isHost) return;
    fp.room(code);
    const cmd = (type: string) => call(EVENTS.cmd, { type });
    fp.caps(['pause', 'resume', 'skip', 'restart-round']);
    fp.on('pause', () => void cmd('pause'));
    fp.on('resume', () => void cmd('resume'));
    // Tint skips a clue-giver only before the first clue; later phases move on with "next".
    fp.on('skip', async () => { if (!(await cmd('skip')).ok) await cmd('next'); });
    fp.on('restart-round', () => void cmd('restart'));
  }, [isHost, code]);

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
  if (!state || state.code !== code) return <div className="tv tv-boot grain"><Wordmark size="l" /></div>;

  const host = state.audience === 'host';
  return (
    <div className={`tv grain phase-${state.game?.phase ?? 'lobby'}`}>
      <header className="tv-top">
        <Wordmark size="s" />
        <Status state={state} />
        <span className="tv-top-right">
          <span className="code-tag" aria-label={`Room code ${state.code}`}><span className="mono">ROOM</span>{state.code}</span>
          <Connection />
          <Controls />
          <button className="icon-btn" aria-label="Full screen (F)" onClick={() => void fullscreen()}><Icon name="fit" /></button>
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

const PHASE_NAME: Record<string, string> = { pick: 'Card dealt', guess1: 'First guesses', clue2: 'Second clue', guess2: 'Second guesses', reveal: 'Reveal' };

function Status({ state }: { state: StateMsg }) {
  const g = state.game;
  if (!g || g.phase === 'over') return null;
  const t = g.turns.at(-1)!;
  return (
    <span className="tv-status">
      <span className="mono">{t.tiebreak ? `TIE-BREAK ${g.tiebreaks}` : `TURN ${String(g.turnNo).padStart(2, '0')} / ${String(g.totalTurns).padStart(2, '0')}`}</span>
      <span className="phase-pill">{PHASE_NAME[g.phase]}</span>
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
        if (g.phase === 'reveal') {
          sfx.reveal();
          // The points chime lands with the score labels on the board.
          const best = Math.max(0, ...(t?.markers.map((m) => m.points ?? 0) ?? []));
          setTimeout(() => sfx.point(best), 2000);
        }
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
  const c = state.config;
  const teams = c.mode === 'teams';
  const last = state.history[0];
  const host = state.audience === 'host';
  const problem = startProblem(c, Object.fromEntries(state.players.map((p) => [p.id, p.team])), state.players.map((p) => p.id));
  const [error, setError] = useState('');
  const rules = Object.values(c.rules).filter(Boolean).length;
  return (
    <main className="lobby">
      <section className="lobby-join">
        <p className="hand lobby-hand">grab your phone</p>
        <div className="code-sticker">
          <span className="mono">ROOM CODE</span>
          <b className="big-code">{state.code}</b>
          <Star className="code-star" />
        </div>
        <AnnounceButton code={state.code} />
        <div className="join-box">
          <div className="qr-card"><Qr url={url} /><span className="tape" aria-hidden /></div>
          <div className="join-how">
            <p className="label">SCAN, OR OPEN</p>
            <p className="join-url mono">{location.host}/j</p>
            <p className="label">AND TYPE THE CODE</p>
          </div>
        </div>
        <ul className="settings mono" aria-label="Game settings">
          <li><span>MODE</span><b>{teams ? `${c.teams.length} TEAMS` : 'SOLO'}</b></li>
          <li><span>CLUES EACH</span><b>{n >= 3 ? cluesEach(n) : '-'}</b></li>
          <li><span>REVEAL</span><b>{c.revealSeconds}S</b></li>
          <li><span>CLUE RULES</span><b>{rules}/3</b></li>
          <li><span>HOST</span><b>THIS SCREEN</b></li>
        </ul>
        {host ? (
          <div className="lobby-start">
            <button className="btn primary big" disabled={!!problem} onClick={async () => { const r = await call(EVENTS.start); setError(r.ok ? '' : r.error); }}>Start the game</button>
            <p className="hint">{problem ?? `${n} in. Settings: press H.`}</p>
            {error && <p className="error" role="alert">{error}</p>}
          </div>
        ) : <p className="sub">{n < 3 ? `${plural(3 - n, 'more player')} to start.` : `${n} in. Waiting for the host.`}</p>}
        {last && <p className="label">LAST GAME WON BY <b>{last.winner}</b></p>}
      </section>
      <section className="lobby-right">
        <h1 className="display lobby-h">Everyone sees it <span className="pink">differently.</span></h1>
        <div className="lobby-plate">
          <Board coords={c.coords} className="lobby-board" />
          <Scribble className="deco lobby-scribble" />
        </div>
        <div className="roster-head">
          <p className="label">PLAYERS <b className="mono">{n}/{c.maxPlayers}</b>{teams && <span> / TEAMS MODE</span>}</p>
        </div>
        <ul className={`roster${teams ? ' teams' : ''}`} aria-live="polite">
          <AnimatePresence>
            {(teams ? [...state.players].sort((a, b) => a.team - b.team) : state.players).map((p, k) => (
              <motion.li key={p.id} layout className={`sticker${p.online ? '' : ' off'}`} style={{ rotate: `${[-2.5, 1.8, -1, 2.6, -1.8][k % 5]}deg` }}
                initial={{ opacity: 0, scale: 1.6, y: -30 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.6 }} transition={{ type: 'spring', stiffness: 380, damping: 18 }}>
                <Mark look={lookOf(state, p.id)} size={52} />
                <span className="r-name">{p.name}</span>
                <span className={`r-state mono${p.online ? '' : ' warn'}`}>{p.online ? (teams ? state.config.teams[p.team]?.name.toUpperCase() : 'IN') : 'OFFLINE'}</span>
              </motion.li>
            ))}
          </AnimatePresence>
          {Array.from({ length: Math.max(0, 3 - n) }, (_, k) => <li key={`e${k}`} className="sticker empty"><StarLine className="slot" /><span className="hand">waiting...</span></li>)}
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
          <p className="plate-cap"><span>PLATE {String(g.turnNo).padStart(2, '0')}{t.clue1 ? ` / “${t.clue1.toUpperCase()}”` : ''}</span><span>{revealed ? `TARGET ${coord(t.target!)} / FRAME 3 X 3` : '480 SAMPLES / TARGET WITHHELD'}</span></p>
        </div>
      </section>
      <aside className="rail">
        <Clue state={state} turn={t} />
        <Progress state={state} turn={t} />
        <Scores state={state} />
        {g.upNext && !revealed && <p className="label">NEXT CLUE-GIVER <b>{nameOf(state, g.upNext)}</b></p>}
      </aside>
      <AnimatePresence>{revealed && <RevealCard key={g.turns.length} state={state} turn={t} />}</AnimatePresence>
      <PhaseFlash key={`${g.turns.length}-${g.phase}`} phase={g.phase} giver={nameOf(state, g.giver)} />
    </main>
  );
}

/** A band that sweeps across when the phase changes, then gets out of the way. */
function PhaseFlash({ phase, giver }: { phase: string; giver: string }) {
  const [on, setOn] = useState(true);
  useEffect(() => { const k = setTimeout(() => setOn(false), 1300); return () => clearTimeout(k); }, []);
  const sub: Record<string, string> = { pick: `${giver} holds the card`, guess1: 'one word. place a marker.', clue2: 'two more words incoming', guess2: 'second marker. last chance.', reveal: 'hold your breath' };
  return (
    <AnimatePresence>
      {on && (
        <motion.div className={`flash flash-${phase}`} aria-hidden initial={{ clipPath: 'inset(0 100% 0 0)' }} animate={{ clipPath: 'inset(0 0% 0 0)' }} exit={{ clipPath: 'inset(0 0 0 100%)' }} transition={{ duration: 0.45, ease }}>
          <span className="flash-title">{PHASE_NAME[phase]}</span>
          <span className="hand">{sub[phase]}</span>
        </motion.div>
      )}
    </AnimatePresence>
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
        <Mark look={giver} size={58} />
        <div>
          <p className="label">CLUE-GIVER</p>
          <p className="giver-name">{giver.name}</p>
          <p className="hand giver-say">{say[g.phase]}</p>
        </div>
      </div>
      <div className="clues">
        <AnimatePresence mode="popLayout">
          {t.clue1 ? (
            <motion.p key="c1" className="clue one" initial={{ opacity: 0, scale: 1.5, rotate: -6 }} animate={{ opacity: 1, scale: 1, rotate: -1.5 }} transition={{ type: 'spring', stiffness: 300, damping: 20 }}>
              <span className="clue-n mono">01</span><span className="clue-w">{t.clue1}</span>
            </motion.p>
          ) : (
            <motion.p key="wait" className="clue waiting" exit={{ opacity: 0 }}><span className="clue-n mono">01</span><span className="dots" aria-label="waiting">···</span></motion.p>
          )}
          {t.clue2 && (
            <motion.p key="c2" className="clue two" initial={{ opacity: 0, scale: 1.6, rotate: 8 }} animate={{ opacity: 1, scale: 1, rotate: 1.5 }} transition={{ type: 'spring', stiffness: 300, damping: 18 }}>
              <span className="clue-n mono">02</span><span className="clue-w">{t.clue2}</span><Burst className="new-burst">NEW</Burst>
            </motion.p>
          )}
          {g.phase === 'clue2' && <motion.p key="w2" className="clue waiting" exit={{ opacity: 0 }}><span className="clue-n mono">02</span><span className="dots">···</span></motion.p>}
          {t.passed && <p key="pass" className="clue passed"><span className="clue-n mono">02</span><span className="hand">passed!</span></p>}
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
      <p className="label">{round ? 'SECOND' : 'FIRST'} MARKERS <b className="mono">{done}/{t.guessers.length}</b></p>
      <div className="meter" aria-hidden><i style={{ width: `${(done / Math.max(1, t.guessers.length)) * 100}%` }} /></div>
      <ul className="who">
        {t.guessers.map((k) => {
          const m = t.markers.find((x) => x.key === k && x.round === round);
          return (
            <li key={k} className={m ? 'in' : ''}>
              <Mark look={lookOf(state, k)} size={30} second={round === 1} />
              <span>{keyName(state, k)}</span>
              <span className="mono">{m ? coord(m.cell) : '...'}</span>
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
      <p className="label">LEADERBOARD</p>
      <ol>
        {rows.map((r, k) => (
          <motion.li key={r.key} layout transition={spring}>
            <span className="mono dim">{k + 1}</span>
            <Mark look={r.look} size={26} />
            <span className="s-name">{r.look.name}</span>
            <b className="num"><Count to={r.score} /></b>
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
    <motion.section className="reveal-card" initial={{ opacity: 0, x: 60, rotate: 3 }} animate={{ opacity: 1, x: 0, rotate: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.6, ease, delay: 1.6 }} aria-live="polite">
      <p className="label">THE TARGET WAS</p>
      <Chip i={target} label={`“${t.clue1}”${t.clue2 ? ` / “${t.clue2}”` : ''}`} className="reveal-chip" />
      <Readout i={target} />
      <ul className="tally">
        {rows.map(([k, p], j) => (
          <motion.li key={k} initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 2.1 + j * 0.1, ...spring }}>
            <Mark look={lookOf(state, k)} size={30} /><span>{keyName(state, k)}</span><b className={`num${p ? '' : ' dim'}`}>+{p}</b>
          </motion.li>
        ))}
        <li className="giver-row"><Mark look={lookOf(state, t.giverKey)} size={30} /><span>{keyName(state, t.giverKey)} <span className="hand dim">for the clue</span></span><b className="num">+{t.giverPoints}</b></li>
      </ul>
      {t.card && <p className="label">CARD {t.card.id} / {THEMES[t.card.theme].name.toUpperCase()}</p>}
      <div className="card-row">{t.card?.targets.map((i) => <i key={i} className={i === target ? 'on' : ''} style={{ background: BOARD[i].hex }} title={coord(i)} />)}</div>
      {g.paused === null && <p className="countdown"><span className="mono">NEXT TURN IN</span><b className="num">{Math.ceil(left / 1000)}</b></p>}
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
  useEffect(() => {
    const fp = window.FutileParty, g = state.game!;
    const once = `tint.party.${state.code}.${g.startedAt}`;
    if (state.audience !== 'host' || !fp?.isHost || sessionStorage.getItem(once)) return;
    sessionStorage.setItem(once, '1');
    const teams = state.config.mode === 'teams';
    const players = state.players.filter((p) => p.id in g.team);
    const rows = players.map((p) => ({ name: p.name, score: g.scores[keyOf({ config: state.config, team: g.team }, p.id)] ?? 0, ...(teams && { team: state.config.teams[g.team[p.id]]?.name }) }));
    const highlights = [
      r.clueBy && `Best clue: "${r.clueBy.clue1}" by ${nameOf(state, r.clueBy.giver)}`,
      r.closest && `Most accurate: ${keyName(state, r.closest[0])}`,
    ].filter((x): x is string => !!x);
    fp.results(rows, { rounds: g.turns.filter((t) => t.target !== null).length, highlights, over: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <main className="over">
      <section className="over-win">
        <p className="hand over-hand">the results are in</p>
        <p className="label">{winners.length > 1 ? 'JOINT WINNERS' : 'WINNER'} / FINAL PLATE</p>
        <div className="win-wrap">
          <motion.h1 className="win-name" initial={{ opacity: 0, scale: 1.4, rotate: -4 }} animate={{ opacity: 1, scale: 1, rotate: -2 }} transition={{ type: 'spring', stiffness: 160, damping: 14 }}>
            {winners.map((x) => x.look.name).join(' & ')}
          </motion.h1>
          <Brush className="win-brush" />
          <motion.span className="win-burst" initial={{ scale: 0, rotate: -40 }} animate={{ scale: 1, rotate: 10 }} transition={{ delay: 0.6, type: 'spring', stiffness: 260, damping: 12 }}>
            <Burst><b className="num">{top}</b><span className="mono">PTS</span></Burst>
          </motion.span>
          <Star className="deco w1" /><StarLine className="deco w2" />
        </div>
        <p className="win-line">{winners.length > 1 ? 'share the sharpest eye in the room.' : 'has the sharpest eye in the room.'}</p>
        <ol className="final">
          {rows.map((x, k) => (
            <motion.li key={x.key} initial={{ opacity: 0, x: -30 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.8 + k * 0.08, ...spring }} className={x.score === top ? 'top' : ''}>
              <span className="mono dim">{String(k + 1).padStart(2, '0')}</span><Mark look={x.look} size={36} /><span>{x.look.name}</span><b className="num"><Count to={x.score} ms={1500} /></b>
            </motion.li>
          ))}
        </ol>
        {state.audience !== 'player' && <p className="hint">Host: rematch or back to the lobby from the controls (H).</p>}
      </section>
      <section className="over-recap">
        <h2 className="display over-h">Match notes<Reg className="over-reg" /></h2>
        <ul className="notes">
          {r.best && <Note label="Closest guess" i={r.best.m.cell} target={r.best.t.target!}>{keyName(state, r.best.m.key)} on “{r.best.m.round ? r.best.t.clue2 : r.best.t.clue1}”, {r.best.m.points ? `+${r.best.m.points}` : 'no points'}</Note>}
          {r.closest && <li className="note"><span className="label">MOST ACCURATE</span><p className="note-big">{keyName(state, r.closest[0])}</p><p>{Math.round(r.closest[1] * 100)} units of colour off per guess, on average</p></li>}
          {r.clueBy && <Note label="Best clue" i={r.clueBy.target!} target={r.clueBy.target!}>“{r.clueBy.clue1}” by {nameOf(state, r.clueBy.giver)}, {plural(r.clueBy.giverPoints ?? 0, 'point')}</Note>}
          {r.wild && <Note label="Most surprising guess" i={r.wild.m.cell} target={r.wild.t.target!}>{keyName(state, r.wild.m.key)} read “{r.wild.m.round ? r.wild.t.clue2 : r.wild.t.clue1}” as this</Note>}
        </ul>
        <h2 className="label">EVERY TARGET</h2>
        <ul className="targets">
          {state.game!.turns.filter((t) => t.target !== null).map((t, k) => (
            <li key={k} title={`${t.clue1}${t.clue2 ? ` / ${t.clue2}` : ''}`}><Chip i={t.target!} label={t.clue1 ?? ''} /></li>
          ))}
        </ul>
      </section>
    </main>
  );
}

function Note({ label, i, target, children }: { label: string; i: number; target: number; children: React.ReactNode }) {
  return (
    <li className="note">
      <span className="label">{label.toUpperCase()}</span>
      <div className="pair">
        <span><i style={{ background: BOARD[i].hex }} /><span className="mono">{i === target ? 'TARGET' : 'GUESS'} {coord(i)}</span></span>
        {i !== target && <span><i style={{ background: BOARD[target].hex }} /><span className="mono">TARGET {coord(target)}</span></span>}
      </div>
      <p>{children}</p>
    </li>
  );
}
