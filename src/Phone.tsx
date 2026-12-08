// The phone: join, pick a marker, give clues from a private card, and place markers on a zoomable board.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { BOARD, COLS, ROWS } from '../shared/board.ts';
import { clueProblem } from '../shared/clue.ts';
import { INKS, SHAPES, type Shape } from '../shared/config.ts';
import { keyOf } from '../shared/engine.ts';
import { EVENTS, type StateMsg } from '../shared/protocol.ts';
import { Connection, Controls, Notice, go } from './App.tsx';
import { HostPanel } from './Host.tsx';
import { bindWith, buzz, call, clearState, hostToken, pref, savePref, saveSeat, seat, socket, takeHostKey, useGameState } from './net.ts';
import { sfx } from './sound.ts';
import { Board, Icon, Mark, Readout, Swatch, Wordmark, coord, ease, keyName, lookOf, marksOf, nameOf, spring, standings } from './ui.tsx';

export function Phone({ code: initial }: { code: string }) {
  const state = useGameState();
  const [code, setCode] = useState(initial);
  const [bound, setBound] = useState<'no' | 'trying' | 'yes'>(initial && seat(initial) ? 'trying' : 'no');
  const [gone, setGone] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);

  useEffect(() => {
    if (!code) return;
    takeHostKey(code);
    const s = seat(code);
    if (!s) return;
    bindWith(async () => {
      const r = await call(EVENTS.resume, { code, token: s.token });
      if (!r.ok) { saveSeat(code, null); setBound('no'); return; }
      setBound('yes');
      const k = hostToken(code);
      if (k) await call(EVENTS.claim, { token: k });
    });
    const kicked = () => { saveSeat(code, null); setGone('The host removed you from this room.'); };
    const closed = () => { saveSeat(code, null); setGone('The host closed this room.'); };
    socket.on(EVENTS.kicked, kicked);
    socket.on(EVENTS.closed, closed);
    return () => { socket.off(EVENTS.kicked, kicked); socket.off(EVENTS.closed, closed); };
  }, [code, bound === 'yes']); // eslint-disable-line react-hooks/exhaustive-deps

  if (gone) return <Notice title={gone} action={<a className="btn" href="/">Front page</a>} />;
  if (bound === 'trying' && !state) return <div className="phone boot"><Wordmark size="m" /></div>;
  if (bound !== 'yes' || !state?.you) return <Join code={code} onJoined={(c) => { setCode(c); setBound('yes'); }} />;

  return (
    <div className="phone">
      <header className="phone-top">
        <Mark look={lookOf(state, state.you.id)} size={28} />
        <span className="p-name">{nameOf(state, state.you.id)}</span>
        <span className="p-score mono">{state.game ? `${state.game.scores[keyOf({ config: state.config, team: state.game.team }, state.you.id)] ?? 0} PTS` : state.code}</span>
        <Connection />
        <Controls />
        {state.host && <button className="icon-btn" aria-label="Host controls" aria-expanded={sheet} onClick={() => setSheet(!sheet)}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12" /><circle cx="16" cy="6" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="18" r="2" /></svg>
        </button>}
      </header>
      <PhoneStage state={state} />
      <AnimatePresence>
        {sheet && state.host && (
          <motion.aside className="sheet" initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ duration: 0.3, ease }} aria-label="Host controls">
            <button className="icon-btn drawer-close" aria-label="Close host controls" onClick={() => setSheet(false)}><Icon name="close" /></button>
            <HostPanel state={state} />
          </motion.aside>
        )}
      </AnimatePresence>
    </div>
  );
}

// ---- Joining --------------------------------------------------------------------------------------------------

function Join({ code: initial, onJoined }: { code: string; onJoined: (code: string) => void }) {
  const state = useGameState();
  const [code, setCode] = useState(initial);
  const [name, setName] = useState(pref('name', ''));
  const [inkIx, setInk] = useState(pref('ink', 5));
  const [shape, setShape] = useState<Shape>(pref('shape', 'circle'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
  // Peek at the room so taken inks show as taken. The TV view is public, so this reveals nothing new.
  useEffect(() => {
    if (clean.length !== 4) return;
    bindWith(async () => { await call(EVENTS.watch, { code: clean }); });
  }, [clean]);
  const taken = new Set(state?.code === clean ? state.players.map((p) => p.ink) : []);
  useEffect(() => { if (taken.has(inkIx)) { const free = INKS.findIndex((_, k) => !taken.has(k)); if (free >= 0) setInk(free); } }, [taken.size]); // eslint-disable-line react-hooks/exhaustive-deps

  async function join(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const r = await call(EVENTS.join, { code: clean, name: name.trim(), ink: inkIx, shape });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    saveSeat(clean, { token: r.token, id: r.id });
    savePref('name', name.trim());
    savePref('ink', inkIx);
    savePref('shape', shape);
    sfx.join();
    buzz(20);
    if (location.pathname !== `/j/${clean}`) history.replaceState(null, '', `/j/${clean}`);
    const k = hostToken(clean);
    if (k) await call(EVENTS.claim, { token: k });
    onJoined(clean);
  }
  const look = { ink: inkIx, shape, letter: (name.trim()[0] ?? '?').toUpperCase(), name: name || 'You' };
  return (
    <main className="join">
      <Wordmark size="m" />
      <form onSubmit={join} className="join-form">
        {!initial && (
          <label className="field"><span>Room code</span>
            <input className="input mono code-input" value={clean} onChange={(e) => setCode(e.target.value)} placeholder="CODE" autoCapitalize="characters" autoComplete="off" />
          </label>
        )}
        {initial && <p className="label">ROOM <b className="mono">{clean}</b></p>}
        <label className="field"><span>Your name</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={14} autoComplete="nickname" placeholder="Name" />
        </label>
        <LookPicker look={look} taken={taken} setInk={setInk} setShape={setShape} />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn primary wide" disabled={busy || clean.length !== 4 || !name.trim()}>Join the game</button>
      </form>
      <button className="link" onClick={() => { clearState(); go('/'); }}>Front page</button>
    </main>
  );
}

function LookPicker({ look, taken, setInk, setShape }: { look: { ink: number; shape: Shape; letter: string; name: string }; taken: Set<number>; setInk: (k: number) => void; setShape: (s: Shape) => void }) {
  return (
    <div className="look">
      <div className="look-preview"><Mark look={look} size={64} /><span className="label">{INKS[look.ink].name.toUpperCase()} {look.shape.toUpperCase()}</span></div>
      <p className="label">MARKER INK</p>
      <div className="inks" role="radiogroup" aria-label="Marker ink">
        {INKS.map((x, k) => (
          <button type="button" key={x.name} role="radio" aria-checked={look.ink === k} aria-label={`${x.name}${taken.has(k) && look.ink !== k ? ', taken' : ''}`}
            disabled={taken.has(k) && look.ink !== k} className={`ink${look.ink === k ? ' on' : ''}`} style={{ background: x.hex }} onClick={() => setInk(k)} />
        ))}
      </div>
      <p className="label">MARKER SHAPE</p>
      <div className="shapes" role="radiogroup" aria-label="Marker shape">
        {SHAPES.map((s) => (
          <button type="button" key={s} role="radio" aria-checked={look.shape === s} aria-label={s} className={`shape${look.shape === s ? ' on' : ''}`} onClick={() => setShape(s)}>
            <Mark look={{ ...look, shape: s }} size={34} title={s} />
          </button>
        ))}
      </div>
    </div>
  );
}

// ---- Stages -------------------------------------------------------------------------------------------------------

function PhoneStage({ state }: { state: StateMsg }) {
  const g = state.game;
  const me = state.you!.id;
  let scene: React.ReactNode;
  let key = g ? `${g.phase}-${g.turns.length}` : 'lobby';
  if (!g) scene = <PhoneLobby state={state} />;
  else if (g.phase === 'over') scene = <PhoneOver state={state} />;
  else if (!(me in g.team)) { scene = <p className="sub center">You joined after the start. You are in from the next game.</p>; key = 'late'; }
  else if (g.giver === me && g.phase !== 'reveal') scene = <Giver state={state} />;
  else if (g.phase === 'guess1' || g.phase === 'guess2') scene = <Guess state={state} />;
  else if (g.phase === 'reveal') scene = <PhoneReveal state={state} />;
  else scene = <Wait state={state} />;
  return (
    <main className="p-stage">
      <AnimatePresence mode="wait">
        <motion.div key={key} className="p-scene" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.25, ease }}>
          {scene}
        </motion.div>
      </AnimatePresence>
      {g?.paused != null && g.phase !== 'over' && <div className="paused" role="status"><span className="tag warn">PAUSED BY THE HOST</span></div>}
    </main>
  );
}

function PhoneLobby({ state }: { state: StateMsg }) {
  const me = state.players.find((p) => p.id === state.you!.id)!;
  const [error, setError] = useState('');
  const taken = new Set(state.players.filter((p) => p.id !== me.id).map((p) => p.ink));
  const look = { ink: me.ink, shape: me.shape, letter: me.name[0].toUpperCase(), name: me.name };
  const set = async (ink: number, shape: Shape) => { const r = await call(EVENTS.look, { ink, shape }); setError(r.ok ? '' : r.error); if (r.ok) sfx.tap(); };
  return (
    <div className="p-lobby">
      <h1>You're in. Watch the TV.</h1>
      <p className="sub">{state.players.length < 3 ? 'Waiting for at least three players.' : 'Waiting for the host to start.'}</p>
      {state.config.mode === 'teams' && (
        <div className="seg" role="radiogroup" aria-label="Your team">
          {state.config.teams.map((t, k) => (
            <button key={k} role="radio" aria-checked={me.team === k} className={me.team === k ? 'on' : ''} onClick={async () => { const r = await call(EVENTS.team, { team: k }); setError(r.ok ? '' : r.error); }}>
              <Mark look={{ ink: t.ink, shape: t.shape, letter: t.name[0], name: t.name }} size={22} /> {t.name}
            </button>
          ))}
        </div>
      )}
      <LookPicker look={look} taken={taken} setInk={(k) => set(k, me.shape)} setShape={(s) => set(me.ink, s)} />
      {error && <p className="error" role="alert">{error}</p>}
      <button className="link" onClick={async () => { await call(EVENTS.leave); saveSeat(state.code, null); clearState(); go('/'); }}>Leave this room</button>
    </div>
  );
}

function Wait({ state }: { state: StateMsg }) {
  const g = state.game!;
  const t = g.turns.at(-1)!;
  const giver = nameOf(state, g.giver);
  const mine = t.markers.filter((m) => m.key === keyOf({ config: state.config, team: g.team }, state.you!.id));
  return (
    <div className="p-wait">
      <Mark look={lookOf(state, g.giver!)} size={56} />
      <h1>{g.phase === 'pick' ? `${giver} is choosing a colour.` : `${giver} is thinking of two words.`}</h1>
      {t.clue1 && <p className="clue-big">“{t.clue1}”</p>}
      {mine.length > 0 && <p className="sub">Your marker: {mine.map((m) => coord(m.cell)).join(', ')}</p>}
      {!t.guessers.includes(keyOf({ config: state.config, team: g.team }, state.you!.id)) && t.tiebreak && <p className="sub">Tie-break turn. You watch this one.</p>}
    </div>
  );
}

// ---- Clue-giver ---------------------------------------------------------------------------------------------------

function Giver({ state }: { state: StateMsg }) {
  const g = state.game!;
  const t = g.turns.at(-1)!;
  const secret = state.you!.secret;
  const [slot, setSlot] = useState<number | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const second = g.phase === 'clue2';
  const words = second ? 2 : 1;
  const live = text.trim() ? clueProblem(text, words, state.config.rules) : null;
  const card = secret?.card;
  const target = secret?.target ?? (slot !== null && card ? card.targets[slot] : null);

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    setBusy(true);
    const r = await call(EVENTS.act, second ? { type: 'clue', text } : { type: 'clue', text, slot });
    setBusy(false);
    setError(r.ok ? '' : r.error);
    if (r.ok) { setText(''); sfx.clue(); buzz(30); }
  }
  async function act(type: 'pass' | 'redraw') {
    setBusy(true);
    const r = await call(EVENTS.act, { type });
    setBusy(false);
    setError(r.ok ? '' : r.error);
    if (type === 'redraw' && r.ok) setSlot(null);
  }

  if (g.phase === 'guess1' || g.phase === 'guess2') {
    return (
      <div className="p-giver">
        <p className="kicker mono">YOUR CLUE IS OUT</p>
        <p className="clue-big">“{g.phase === 'guess1' ? t.clue1 : t.clue2}”</p>
        <p className="sub">{t.guessers.length - g.waiting.length} of {t.guessers.length} markers down. Keep a straight face.</p>
        <Board marks={marksOf(state, t.markers)} mine={target} className="mini" />
        {target !== null && <p className="label">YOUR TARGET <Swatch i={target} /></p>}
      </div>
    );
  }

  return (
    <div className="p-giver">
      {second && <h1>Second clue.</h1>}
      {!second && card && (
        <>
          <h1>You're the clue-giver. Pick one colour; only you can see this card.</h1>
          <motion.div className="card" key={card.id} initial={{ rotateY: 90, opacity: 0 }} animate={{ rotateY: 0, opacity: 1 }} transition={{ duration: 0.5, ease }}>
            <div className="card-head mono"><span>TINT / CARD {card.id}</span><span>{card.theme.toUpperCase()}</span></div>
            <div className="card-grid" role="radiogroup" aria-label="Choose your target colour">
              {card.targets.map((i, k) => (
                <button key={i} role="radio" aria-checked={slot === k} className={`target${slot === k ? ' on' : ''}`} onClick={() => { setSlot(k); sfx.tap(); buzz(10); }}>
                  <i style={{ background: BOARD[i].hex }} />
                  <span className="mono">{BOARD[i].id}</span>
                  <Readout i={i} />
                </button>
              ))}
            </div>
          </motion.div>
          {t.redraws < 3 && <button className="link" disabled={busy} onClick={() => act('redraw')}>Swap for a new card ({3 - t.redraws} left)</button>}
        </>
      )}
      {second && (
        <>
          <p className="sub">First clue was “{t.clue1}”. Now two words, or pass and go straight to the reveal.</p>
          <Board marks={marksOf(state, t.markers)} mine={target} className="mini" />
        </>
      )}
      {(second || slot !== null) && (
        <motion.form className="clue-form" onSubmit={send} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={spring}>
          {!second && target !== null && <p className="label">TARGET <Swatch i={target} /></p>}
          <label className="field"><span>{second ? 'Two words' : 'One word'}</span>
            <input className="input clue-input" value={text} onChange={(e) => setText(e.target.value)} maxLength={40} autoComplete="off" autoCapitalize="words" enterKeyHint="send" placeholder={second ? 'Iced latte' : 'Espresso'} />
          </label>
          <p className={`hint${live ? ' warn' : ''}`} aria-live="polite">{live ?? 'No basic colour names, no coordinates, nothing in the room.'}</p>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="row">
            <button className="btn primary" disabled={busy || !text.trim() || !!live}>Give clue</button>
            {second && <button type="button" className="btn" disabled={busy} onClick={() => act('pass')}>Pass</button>}
          </div>
        </motion.form>
      )}
    </div>
  );
}

// ---- Guessing -----------------------------------------------------------------------------------------------------

function Guess({ state }: { state: StateMsg }) {
  const g = state.game!;
  const t = g.turns.at(-1)!;
  const me = state.you!.id;
  const key = keyOf({ config: state.config, team: g.team }, me);
  const round = g.phase === 'guess1' ? 0 : 1;
  const placed = t.markers.find((m) => m.key === key && m.round === round);
  const first = t.markers.find((m) => m.key === key && m.round === 0);
  const [sel, setSel] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const taken = new Set(t.markers.map((m) => m.cell));
  const free = (i: number) => !taken.has(i) || (state.config.sameSquare && round === 1 && first?.cell === i);
  // Someone else took my square: keep the selection visible but block the button.
  const blocked = sel !== null && !free(sel);

  if (!t.guessers.includes(key)) return <Wait state={state} />;
  if (placed) {
    return (
      <div className="placed">
        <motion.div initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={spring}><Mark look={lookOf(state, key)} size={72} second={round === 1} /></motion.div>
        <h1>{placed.by === me ? 'Marker down.' : `${nameOf(state, placed.by)} placed your team's marker.`}</h1>
        <p className="label">ON <Swatch i={placed.cell} /></p>
        <p className="sub">{g.waiting.length ? `Waiting for ${g.waiting.map((k) => keyName(state, k)).join(', ')}.` : 'Everyone is in.'}</p>
      </div>
    );
  }
  async function place() {
    if (sel === null) return;
    setBusy(true);
    const r = await call(EVENTS.act, { type: 'guess', cell: sel });
    setBusy(false);
    setError(r.ok ? '' : r.error);
    if (r.ok) { sfx.place(); buzz([15, 40, 25]); }
  }
  return (
    <div className="guess">
      <div className="guess-clue">
        <p className="clue-big">“{round ? t.clue2 : t.clue1}”</p>
        <p className="label">{round ? `SECOND MARKER. FIRST CLUE WAS “${t.clue1}”` : 'FIRST MARKER'}{state.config.mode === 'teams' ? '. ONE PER TEAM: TALK IT OVER' : ''}</p>
      </div>
      <Picker state={state} sel={sel} setSel={(i) => { setSel(i); setError(''); sfx.tap(); }} />
      <div className="dock">
        {sel === null ? <p className="hint">Tap a square to select it. Pinch or use + and - to zoom.</p> : (
          <>
            <i className="dock-chip" style={{ background: BOARD[sel].hex }} />
            <div className="dock-info">
              <b className="mono">{coord(sel)}</b>
              <span className="hint">{blocked ? 'Taken. Pick another square.' : 'Selected. Nothing is placed until you confirm.'}</span>
            </div>
            <Nudge sel={sel} setSel={setSel} />
            <button className="btn primary" disabled={busy || blocked} onClick={place}>Place</button>
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
      </div>
    </div>
  );
}

/** Arrow pad: step the selection one square at a time, for fingers wider than a square. */
function Nudge({ sel, setSel }: { sel: number; setSel: (i: number) => void }) {
  const r = Math.floor(sel / COLS), c = sel % COLS;
  const to = (dr: number, dc: number) => { const nr = r + dr, nc = c + dc; if (nr >= 0 && nr < ROWS && nc >= 0 && nc < COLS) setSel(nr * COLS + nc); };
  return (
    <div className="nudge" role="group" aria-label="Move selection">
      <button aria-label="Up" onClick={() => to(-1, 0)}><Icon name="up" size={16} /></button>
      <button aria-label="Left" onClick={() => to(0, -1)}><Icon name="left" size={16} /></button>
      <button aria-label="Right" onClick={() => to(0, 1)}><Icon name="right" size={16} /></button>
      <button aria-label="Down" onClick={() => to(1, 0)}><Icon name="down" size={16} /></button>
    </div>
  );
}

const MIN_CELL = 10, MAX_CELL = 56;

/** Zoom and pan by native scrolling, pinch, or buttons. Selection survives every zoom and scroll. */
function Picker({ state, sel, setSel }: { state: StateMsg; sel: number | null; setSel: (i: number) => void }) {
  const g = state.game!;
  const t = g.turns.at(-1)!;
  const box = useRef<HTMLDivElement>(null);
  const [cell, setCell] = useState(0);
  const pinch = useRef<{ d: number; cell: number } | null>(null);
  const fit = () => Math.max(MIN_CELL, (box.current?.clientWidth ?? 360) / COLS);
  useLayoutEffect(() => { setCell(fit()); }, []);

  /** Change zoom keeping the given board cell (or the view centre) in place. */
  function zoom(next: number, around?: number) {
    const el = box.current;
    if (!el || !cell) return;
    next = Math.min(MAX_CELL, Math.max(fit(), next));
    const cx = around !== undefined ? ((around % COLS) + 0.5) * cell : el.scrollLeft + el.clientWidth / 2;
    const cy = around !== undefined ? (Math.floor(around / COLS) + 0.5) * cell : el.scrollTop + el.clientHeight / 2;
    const k = next / cell;
    setCell(next);
    requestAnimationFrame(() => { el.scrollLeft = cx * k - el.clientWidth / 2; el.scrollTop = cy * k - el.clientHeight / 2; });
  }
  const pick = (i: number) => {
    setSel(i);
    // Zoomed out a square is smaller than a fingertip: zoom in on it so the choice can be checked.
    if (cell < 26) zoom(34, i);
  };
  const dist = (e: React.TouchEvent) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
  return (
    <div className="picker-wrap">
      <div className="picker" ref={box}
        onTouchStart={(e) => { if (e.touches.length === 2) pinch.current = { d: dist(e), cell }; }}
        onTouchMove={(e) => { if (e.touches.length === 2 && pinch.current) { zoom(pinch.current.cell * (dist(e) / pinch.current.d)); } }}
        onTouchEnd={() => { pinch.current = null; }}>
        {cell > 0 && (
          <div style={{ width: cell * COLS, height: cell * ROWS }}>
            <Board marks={marksOf(state, t.markers)} selected={sel} onPick={pick} className="pick-board" />
          </div>
        )}
      </div>
      <div className="zoom" role="group" aria-label="Zoom">
        <button aria-label="Zoom in" onClick={() => zoom(cell * 1.5)}><Icon name="plus" /></button>
        <button aria-label="Zoom out" onClick={() => zoom(cell / 1.5)}><Icon name="minus" /></button>
        <button aria-label="Whole board" onClick={() => zoom(0)}><Icon name="fit" /></button>
      </div>
    </div>
  );
}

// ---- Reveal and end -------------------------------------------------------------------------------------------------

function PhoneReveal({ state }: { state: StateMsg }) {
  const g = state.game!;
  const t = g.turns.at(-1)!;
  const me = state.you!.id;
  const key = keyOf({ config: state.config, team: g.team }, me);
  const gave = t.giverKey === key;
  const mine = t.markers.filter((m) => m.key === key);
  const pts = mine.reduce((n, m) => n + (m.points ?? 0), 0) + (gave ? t.giverPoints ?? 0 : 0);
  useEffect(() => { if (pts) buzz(pts >= 3 ? [30, 60, 30, 60, 60] : [30]); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="p-reveal">
      <p className="kicker mono">THE TARGET</p>
      <motion.div className="sample" style={{ background: BOARD[t.target!].hex }} initial={{ clipPath: 'inset(50% 50% 50% 50%)' }} animate={{ clipPath: 'inset(0% 0% 0% 0%)' }} transition={{ duration: 0.6, ease }}>
        <span className="mono">{coord(t.target!)}</span>
      </motion.div>
      <motion.p className="gain" initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ delay: 0.6, ...spring }}>+{pts}</motion.p>
      <ul className="tally">
        {mine.map((m) => <li key={m.round}><span>{m.round ? 'Second' : 'First'} marker</span><Swatch i={m.cell} /><b className="mono">+{m.points}</b></li>)}
        {gave && <li><span>Your clue</span><span /><b className="mono">+{t.giverPoints}</b></li>}
      </ul>
      <Board marks={marksOf(state, t.markers)} target={t.target} frame className="mini" />
    </div>
  );
}

function PhoneOver({ state }: { state: StateMsg }) {
  const rows = standings(state);
  const key = keyOf({ config: state.config, team: state.game!.team }, state.you!.id);
  const rank = rows.findIndex((r) => r.key === key) + 1;
  const top = rows[0]?.score ?? 0;
  const mine = rows.find((r) => r.key === key);
  return (
    <div className="p-over">
      <h1>{mine && mine.score === top ? 'You win.' : rank ? `${['', '1st', '2nd', '3rd'][rank] ?? `${rank}th`} place.` : 'Game over.'}</h1>
      <ol className="final">
        {rows.map((r, k) => <li key={r.key} className={r.key === key ? 'me' : ''}><span className="mono dim">{k + 1}</span><Mark look={r.look} size={24} /><span>{r.look.name}</span><b className="mono">{r.score}</b></li>)}
      </ol>
      <p className="sub">The match notes are on the TV.</p>
    </div>
  );
}
