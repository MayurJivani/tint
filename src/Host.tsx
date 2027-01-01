// Host controls: a drawer on the TV, a sheet on a hosting phone. The host never sees the live card.
import { useEffect, useState } from 'react';
import { THEMES, THEME_IDS } from '../shared/cards.ts';
import { type Config, DEFAULT_TEAMS, INKS, SHAPES } from '../shared/config.ts';
import { startProblem } from '../shared/engine.ts';
import { EVENTS } from '../shared/events.ts';
import type { StateMsg } from '../shared/protocol.ts';
import { call, hostToken } from './net.ts';
import { Icon, Mark, nameOf } from './ui.tsx';

type Run = (event: string, msg?: unknown) => Promise<boolean>;

export function HostPanel({ state }: { state: StateMsg }) {
  const [error, setError] = useState('');
  const run: Run = async (event, msg) => {
    const r = await call(event, msg);
    setError(r.ok ? '' : r.error);
    return r.ok;
  };
  const g = state.game;
  const live = g && g.phase !== 'over';
  return (
    <div className="host">
      {error && <p className="error" role="alert">{error}</p>}
      {live ? <Live state={state} run={run} /> : <LobbyControls state={state} run={run} />}
      <section className="host-section">
        <h3>Room</h3>
        <div className="row">
          {g && <button className="btn small" onClick={() => (g.phase === 'over' || confirm('End this game and go back to the lobby?')) && run(EVENTS.lobby)}>{g.phase === 'over' ? 'Back to lobby' : 'Abandon game'}</button>}
          <button className="btn small danger" onClick={() => confirm('Close the room? Every phone is disconnected.') && run(EVENTS.close)}>Close room</button>
        </div>
      </section>
    </div>
  );
}

/** A new device asked for an offline seat by name; only the host can hand it over. */
export function Asks({ state }: { state: StateMsg }) {
  const [error, setError] = useState('');
  if (!state.asks?.length) return null;
  const decide = async (player: string, allow: boolean) => { const r = await call(EVENTS.decide, { player, allow }); setError(r.ok ? '' : r.error); };
  return (
    <div className="asks" role="alertdialog" aria-label="Seat requests">
      {state.asks.map((a) => (
        <div key={a.id} className="ask">
          <p><b>{a.name}</b> wants their seat back</p>
          <div className="row">
            <button className="btn small primary" onClick={() => decide(a.id, true)}>Allow</button>
            <button className="btn small danger" onClick={() => decide(a.id, false)}>Deny</button>
          </div>
        </div>
      ))}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}

function copy(text: string) { void navigator.clipboard?.writeText(text).catch(() => prompt('Copy this link', text)); }

function LobbyControls({ state, run }: { state: StateMsg; run: Run }) {
  const team = Object.fromEntries(state.players.map((p) => [p.id, p.team]));
  const problem = startProblem(state.config, team, state.players.map((p) => p.id));
  const token = hostToken(state.code);
  const over = state.game?.phase === 'over';
  return (
    <>
      <section className="host-section">
        <button className="btn primary wide" disabled={!!problem} onClick={() => run(over ? EVENTS.rematch : EVENTS.start)}>{over ? 'Rematch' : 'Start the game'}</button>
        {problem && <p className="hint">{problem}</p>}
      </section>
      {token && state.audience === 'host' && (
        <section className="host-section">
          <h3>Invite</h3>
          <div className="row">
            <button className="btn small" onClick={() => copy(`${location.origin}/j/${state.code}`)}>Copy join link</button>
            <button className="btn small" onClick={() => copy(`${location.origin}/j/${state.code}#k=${token}`)}>Play and host from my phone</button>
          </div>
          <p className="hint">The second link gives host controls to whoever opens it.</p>
        </section>
      )}
      <Players state={state} run={run} lobby />
      <Mode state={state} run={run} />
      <Rules state={state} run={run} />
    </>
  );
}

function Players({ state, run, lobby }: { state: StateMsg; run: Run; lobby?: boolean }) {
  const teams = state.config.mode === 'teams';
  return (
    <section className="host-section">
      <h3>Players <span className="dim mono">{state.players.length}/{state.config.maxPlayers}</span></h3>
      {lobby && teams && state.players.length > 1 && <button className="btn small" onClick={() => run(EVENTS.shuffle)}>Shuffle teams</button>}
      {!state.players.length && <p className="hint">Nobody yet.</p>}
      <ul className="host-players">
        {state.players.map((p) => (
          <li key={p.id}>
            <Mark look={{ ink: p.ink, shape: p.shape, letter: p.name[0].toUpperCase(), name: p.name }} size={24} />
            <span className="hp-name">{p.name}</span>
            {!p.online && <span className="tag warn mono">OFFLINE</span>}
            {lobby && teams && (
              <select className="input" aria-label={`Team for ${p.name}`} value={p.team} onChange={(e) => run(EVENTS.move, { player: p.id, team: Number(e.target.value) })}>
                {state.config.teams.map((t, k) => <option key={k} value={k}>{t.name}</option>)}
              </select>
            )}
            <button className="icon-btn" aria-label={`Remove ${p.name}`} onClick={() => confirm(`Remove ${p.name}?${lobby ? '' : ' Their points stay on the board.'}`) && run(EVENTS.kick, { player: p.id })}><Icon name="close" size={16} /></button>
          </li>
        ))}
      </ul>
    </section>
  );
}

const useSet = (state: StateMsg, run: Run) => (patch: Partial<Config>) => run(EVENTS.config, { config: { ...state.config, ...patch } });

function Mode({ state, run }: { state: StateMsg; run: Run }) {
  const c = state.config;
  const set = useSet(state, run);
  const setTeam = (k: number, patch: Partial<Config['teams'][number]>) => set({ teams: c.teams.map((t, j) => (j === k ? { ...t, ...patch } : t)) });
  return (
    <section className="host-section">
      <h3>Mode</h3>
      <div className="seg" role="radiogroup" aria-label="Mode">
        <button role="radio" aria-checked={c.mode === 'solo'} className={c.mode === 'solo' ? 'on' : ''} onClick={() => set({ mode: 'solo' })}>Everyone for themselves</button>
        <button role="radio" aria-checked={c.mode === 'teams'} className={c.mode === 'teams' ? 'on' : ''} onClick={() => set({ mode: 'teams' })}>Teams</button>
      </div>
      {c.mode === 'teams' && <>
        <p className="hint">Each team places one shared marker per guess and scores together. Two players per team at least.</p>
        <div className="seg" role="radiogroup" aria-label="Number of teams">
          {[2, 3, 4].map((n) => (
            <button key={n} role="radio" aria-checked={c.teams.length === n} className={c.teams.length === n ? 'on' : ''}
              onClick={() => set({ teams: n <= c.teams.length ? c.teams.slice(0, n) : [...c.teams, ...DEFAULT_TEAMS.slice(c.teams.length, n)] })}>{n} teams</button>
          ))}
        </div>
        {c.teams.map((t, k) => (
          <div key={k} className="team-edit">
            <Mark look={{ ink: t.ink, shape: t.shape, letter: t.name[0], name: t.name }} size={30} />
            <NameField value={t.name} label={`Team ${k + 1} name`} onCommit={(name) => setTeam(k, { name })} />
            <select className="input" aria-label={`Team ${k + 1} ink`} value={t.ink} onChange={(e) => setTeam(k, { ink: Number(e.target.value) })}>
              {INKS.map((x, j) => <option key={j} value={j}>{x.name}</option>)}
            </select>
            <select className="input" aria-label={`Team ${k + 1} shape`} value={t.shape} onChange={(e) => setTeam(k, { shape: e.target.value as Config['teams'][number]['shape'] })}>
              {SHAPES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
        ))}
      </>}
    </section>
  );
}

/** Commits on blur or Enter, so typing does not send a config per keystroke. */
function NameField({ value, label, onCommit }: { value: string; label: string; onCommit: (v: string) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const commit = () => { const t = v.trim(); if (t && t !== value) onCommit(t); else setV(value); };
  return <input className="input" aria-label={label} maxLength={16} value={v} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} />;
}

function Toggle({ label, hint, on, set }: { label: string; hint?: string; on: boolean; set: (on: boolean) => void }) {
  return (
    <div className="toggle">
      <div><b>{label}</b>{hint && <span className="hint">{hint}</span>}</div>
      <button role="switch" aria-checked={on} aria-label={label} className={`switch${on ? ' on' : ''}`} onClick={() => set(!on)}><i /></button>
    </div>
  );
}

function Rules({ state, run }: { state: StateMsg; run: Run }) {
  const c = state.config;
  const set = useSet(state, run);
  const rule = (k: keyof Config['rules']) => (on: boolean) => set({ rules: { ...c.rules, [k]: on } });
  return (
    <section className="host-section">
      <h3>Clue rules</h3>
      <Toggle label="No basic colour names" hint="Red, blue, green, purple, pink, yellow, orange, brown, white, black, grey." on={c.rules.banBasic} set={rule('banBasic')} />
      <Toggle label="No coordinates or directions" hint="No numbers, positions, or lighter and darker." on={c.rules.banPosition} set={rule('banPosition')} />
      <Toggle label="No repeated clues" on={c.rules.noRepeat} set={rule('noRepeat')} />
      <Toggle label="Second marker may reuse your first square" hint="Off in the original rules." on={c.sameSquare} set={(sameSquare) => set({ sameSquare })} />
      <Toggle label="Tie-break turns" hint="Up to three extra turns if the top score is shared." on={c.tiebreak} set={(tiebreak) => set({ tiebreak })} />
      <h3>Cards</h3>
      <div className="chips" role="group" aria-label="Card themes">
        {THEME_IDS.map((k) => (
          <button key={k} aria-pressed={c.themes.includes(k)} className={`chip${c.themes.includes(k) ? ' on' : ''}`}
            onClick={() => { const next = c.themes.includes(k) ? c.themes.filter((x) => x !== k) : [...c.themes, k]; if (next.length) void set({ themes: next }); }}>
            {THEMES[k].name}
          </button>
        ))}
      </div>
      <h3>Display</h3>
      <label className="field"><span>Reveal shows for</span>
        <select className="input" value={c.revealSeconds} onChange={(e) => set({ revealSeconds: Number(e.target.value) })}>
          {[8, 12, 15, 20, 30, 45, 60].map((s) => <option key={s} value={s}>{s} seconds</option>)}
        </select>
      </label>
      <label className="field"><span>Max players</span>
        <select className="input" value={c.maxPlayers} onChange={(e) => set({ maxPlayers: Number(e.target.value) })}>
          {Array.from({ length: 8 }, (_, k) => k + 3).filter((k) => k >= state.players.length).map((k) => <option key={k} value={k}>{k}</option>)}
        </select>
      </label>
      <Toggle label="Coordinates around the board" on={c.coords} set={(coords) => set({ coords })} />
      <Toggle label="Second screens" hint="Anyone with the code can open a TV view. Targets stay hidden either way." on={c.spectators} set={(spectators) => set({ spectators })} />
      <Toggle label="TV sound" on={c.sound} set={(sound) => set({ sound })} />
      <Toggle label="Reduced motion everywhere" on={c.motion === 'reduced'} set={(on) => set({ motion: on ? 'reduced' : 'full' })} />
    </section>
  );
}

function Live({ state, run }: { state: StateMsg; run: Run }) {
  const g = state.game!;
  const cmd = (type: string) => run(EVENTS.cmd, { type });
  const next: Record<string, string> = {
    guess1: `Stop waiting (${g.waiting.length} still guessing)`,
    guess2: `Stop waiting and reveal (${g.waiting.length} still guessing)`,
    clue2: 'Pass the second clue for them',
    reveal: 'Next turn now',
  };
  return (
    <>
      <section className="host-section">
        <h3>Turn <span className="dim mono">{g.phase.toUpperCase()}</span></h3>
        <p className="hint">Clue-giver: {nameOf(state, g.giver)}. Scores are worked out by the server.</p>
        <div className="row">
          {g.paused === null
            ? <button className="btn small" onClick={() => cmd('pause')}>Pause</button>
            : <button className="btn small primary" onClick={() => cmd('resume')}>Resume</button>}
          {next[g.phase] && <button className="btn small" onClick={() => cmd('next')}>{next[g.phase]}</button>}
          {g.phase === 'pick' && <button className="btn small" onClick={() => confirm(`Skip ${nameOf(state, g.giver)}'s turn?`) && cmd('skip')}>Skip {nameOf(state, g.giver)}</button>}
          {g.phase !== 'reveal' && <button className="btn small" onClick={() => confirm('Restart this turn? Markers are cleared and the clue-giver gets a fresh card.') && cmd('restart')}>Restart turn</button>}
          <button className="btn small danger" onClick={() => confirm('End the game now and show the final scores?') && cmd('end')}>End game</button>
        </div>
      </section>
      <Players state={state} run={run} />
      <p className="hint">A dropped phone keeps its seat; reopening the link puts it back.</p>
    </>
  );
}
