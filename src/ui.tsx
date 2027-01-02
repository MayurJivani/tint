// Shared pieces: wordmark, QR, markers, the board, and helpers that read the public state.
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { BOARD, COLS, ROWS, ROW_LABELS } from '../shared/board.ts';
import { INKS, type Shape } from '../shared/config.ts';
import type { Marker } from '../shared/engine.ts';
import type { StateMsg } from '../shared/protocol.ts';
import { clubPlayer } from './net.ts';

export const ease = [0.22, 1, 0.36, 1] as const;
export const spring = { type: 'spring', stiffness: 420, damping: 30 } as const;
export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** Black or white text, whichever reads on this background. */
export function ink(hex: string) {
  const [r, g, b] = [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.22 ? '#141414' : '#F2F1EC';
}

export function Wordmark({ size = 'm' }: { size?: 's' | 'm' | 'l' | 'xl' }) {
  return (
    <span className={`wordmark wm-${size}`} role="img" aria-label="TINT">
      {'TINT'.split('').map((l, k) => <span key={k} className="wm-l" aria-hidden>{l}</span>)}
    </span>
  );
}

/** The roughen filter the wordmark and brush type use. Mounted once by the app. */
export function Filters() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden focusable="false">
      <filter id="rough"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="4" /><feDisplacementMap in="SourceGraphic" scale="5" /></filter>
    </svg>
  );
}

/** A colour identification chip, like a swatch-book page: the sample, then a printed label. */
export function Chip({ i, label, note, className = '' }: { i: number; label?: string; note?: React.ReactNode; className?: string }) {
  const c = BOARD[i];
  return (
    <figure className={`chip-card ${className}`}>
      <i className="chip-swatch" style={{ background: c.hex }}>{note}</i>
      <figcaption>
        <b>TINT<sup>®</sup></b>
        <span className="mono">{c.id} / {c.hex}</span>
        {label && <span className="chip-name">{label}</span>}
      </figcaption>
    </figure>
  );
}

/** Nil, the Futile Club cat (face pose from Club's Cat.astro). */
const ClubCat = () => (
  <svg viewBox="0 0 100 100" className="club-cat" aria-hidden>
    <path fill="#ff2d87" stroke="#f7f1e6" strokeWidth="4" strokeLinejoin="round" paintOrder="stroke" d="M18 6 L35 30 Q50 25 65 30 L82 6 L86 40 Q93 52 87 63 L96 66 L85 71 L90 81 L77 79 L71 93 L61 83 L50 96 L39 83 L29 93 L23 79 L10 81 L15 71 L4 66 L13 63 Q7 52 14 40 Z" />
    <path fill="#ffffff" opacity="0.35" d="M22 16 L31 30 Q26 33 23 38 Z" />
    <g fill="none" stroke="#0e0b12" strokeWidth="3.2" strokeLinecap="round">
      <path d="M28 50 Q35 45 42 50" />
      <path d="M42 61 Q46 66 50 62 Q54 66 58 61" />
      <path d="M24 60 L6 57 M24 64 L7 66 M76 60 L94 57 M76 64 L93 66" />
    </g>
    <path fill="#0e0b12" d="M47 56 L53 56 L50 59 Z" />
    <path fill="#0e0b12" d="M65 37 L68 45 L76 45 L70 50 L72 58 L65 53 L58 58 L60 50 L54 45 L62 45 Z" />
  </svg>
);

/** Futile Club sign-in as a swatch-book chip with Nil on the sample; names the Club player once signed in. */
export function ClubChip({ join = false }: { join?: boolean }) {
  const p = clubPlayer();
  const body = <>
    <i className="club-swatch"><ClubCat /></i>
    <span className="club-cap">
      <span className="mono" aria-hidden>{p?.name ? 'FUTILE CLUB / MEMBER' : 'FUTILE CLUB / NIL #FF2D87'}</span>
      <b>{p?.name ? `${p.name} · Futile Club` : `${join ? 'Join' : 'Sign in'} with Futile Club`}</b>
    </span>
  </>;
  return p?.name
    ? <div className="club-chip on">{body}</div>
    : <a className="club-chip" href={`/auth/club/start?return=${encodeURIComponent(location.pathname)}`}>{body}</a>;
}

/** OKLCH readout of a board square, printed the way an atlas annotates a sample. */
export function Readout({ i }: { i: number }) {
  const [L, a, b] = BOARD[i].lab;
  const h = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  // Non-breaking inside each pair, so a narrow card wraps between pairs, never inside one.
  return <span className="readout mono">{`L\u00a0${L.toFixed(2)} C\u00a0${Math.hypot(a, b).toFixed(3)} h\u00a0${Math.round(h)}°`}</span>;
}

const ICONS = {
  up: 'M12 19V5M6 11l6-6 6 6', down: 'M12 5v14M6 13l6 6 6-6', left: 'M19 12H5M11 6l-6 6 6 6', right: 'M5 12h14M13 6l6 6-6 6',
  plus: 'M12 5v14M5 12h14', minus: 'M5 12h14', fit: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5', close: 'M6 6l12 12M18 6 6 18',
} as const;
export function Icon({ name, size = 20 }: { name: keyof typeof ICONS; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" aria-hidden><path d={ICONS[name]} /></svg>;
}

export function Qr({ url, code }: { url: string; code: string }) {
  const [svg, setSvg] = useState('');
  useEffect(() => {
    // Only the TV draws a QR, so phones never download the encoder.
    void import('qrcode').then(({ default: QRCode }) => QRCode.toString(url, { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#141414', light: '#00000000' } })).then(setSvg);
  }, [url]);
  // The markup comes from the QR encoder in this page, not from anyone else.
  return <div className="qr" role="img" aria-label={`QR code to join room ${code}`} dangerouslySetInnerHTML={{ __html: svg }} />;
}

const PATHS: Record<Shape, string> = {
  circle: 'M50 8a42 42 0 1 1 0 84a42 42 0 1 1 0-84Z',
  square: 'M12 12h76v76H12Z',
  diamond: 'M50 4 96 50 50 96 4 50Z',
  triangle: 'M50 6 96 90H4Z',
  hexagon: 'M27 10h46l23 40-23 40H27L4 50Z',
  star: 'M50 4l12 30 32 2-25 21 8 32-27-18-27 18 8-32L6 36l32-2Z',
  cross: 'M34 6h32v28h28v32H66v28H34V66H6V34h28Z',
  pill: 'M30 16h40a34 34 0 0 1 0 68H30a34 34 0 0 1 0-68Z',
  drop: 'M50 4C70 32 86 48 86 64a36 36 0 0 1-72 0C14 48 30 32 50 4Z',
  ring: 'M50 6a44 44 0 1 1 0 88a44 44 0 1 1 0-88Zm0 24a20 20 0 1 0 0 40a20 20 0 1 0 0-40Z',
};

export interface Look { ink: number; shape: Shape; letter: string; name: string }

/** A marker: shape, ink and initial, with a light-and-dark outline so it reads on any of the 480 squares. */
export function Mark({ look, size = 32, second = false, title }: { look: Look; size?: number | string; second?: boolean; title?: string }) {
  const fill = INKS[look.ink].hex;
  const text = look.shape === 'ring' ? '#F2F1EC' : ink(fill);
  const y = look.shape === 'triangle' ? 66 : look.shape === 'drop' ? 64 : 58;
  return (
    <svg className="mark" viewBox="-8 -8 116 116" width={size} height={size} role="img" aria-label={title ?? `${look.name}${second ? ', second guess' : ''}`}>
      <path d={PATHS[look.shape]} fill="none" stroke="#141414" strokeWidth="16" strokeLinejoin="round" />
      <path d={PATHS[look.shape]} fill={fill} stroke="#F2F1EC" strokeWidth="6" strokeLinejoin="round" fillRule="evenodd" />
      {look.shape !== 'ring' && <text x="50" y={y} textAnchor="middle" dominantBaseline="middle" fontSize="44" fontWeight="700" fill={text} fontFamily="Inter Tight Variable, system-ui">{look.letter}</text>}
      {look.shape === 'ring' && <text x="50" y="54" textAnchor="middle" dominantBaseline="middle" fontSize="30" fontWeight="800" fill="#141414" stroke="#F2F1EC" strokeWidth="5" paintOrder="stroke" fontFamily="Inter Tight Variable, system-ui">{look.letter}</text>}
      {second && <circle cx="90" cy="10" r="13" fill="#141414" stroke="#F2F1EC" strokeWidth="4" />}
      {second && <text x="90" y="12" textAnchor="middle" dominantBaseline="middle" fontSize="16" fontWeight="800" fill="#F2F1EC" fontFamily="IBM Plex Mono, monospace">2</text>}
    </svg>
  );
}

/** How a marker key (player id, or "t0") looks: in team mode the team's ink and shape. */
export function lookOf(state: StateMsg, key: string): Look {
  if (key.startsWith('t') && state.config.mode === 'teams' && /^t\d$/.test(key)) {
    const t = state.config.teams[Number(key.slice(1))];
    return { ink: t.ink, shape: t.shape, letter: t.name[0].toUpperCase(), name: t.name };
  }
  const p = state.players.find((x) => x.id === key);
  return p ? { ink: p.ink, shape: p.shape, letter: p.name[0].toUpperCase(), name: p.name } : { ink: 0, shape: 'circle', letter: '?', name: 'Gone' };
}
export const nameOf = (state: StateMsg, id: string | null | undefined) => state.players.find((p) => p.id === id)?.name ?? 'Someone';
export const keyName = (state: StateMsg, key: string) => lookOf(state, key).name;

/** Rows for a scoreboard: players in solo, teams in team mode, highest first. */
export function standings(state: StateMsg) {
  const g = state.game;
  // Someone who joins on the results screen is not in that game's table.
  const keys = state.config.mode === 'teams' ? state.config.teams.map((_, k) => `t${k}`) : g?.players ?? state.players.map((p) => p.id);
  return keys.map((key) => ({ key, look: lookOf(state, key), score: g?.scores[key] ?? 0 })).sort((a, b) => b.score - a.score || a.look.name.localeCompare(b.look.name));
}

export const coord = (i: number) => BOARD[i].id;

// ---- The board ----------------------------------------------------------------------------------------------

export interface BoardMark { marker: Pick<Marker, 'key' | 'round' | 'cell' | 'points'>; look: Look }

const pos = (row: number, col: number, h = 1, w = 1) => ({
  left: `${(col / COLS) * 100}%`, top: `${(row / ROWS) * 100}%`, width: `${(w / COLS) * 100}%`, height: `${(h / ROWS) * 100}%`,
});
const span = (c: number, r: number) => {
  const r0 = Math.max(0, Math.floor(c / COLS) - r), r1 = Math.min(ROWS - 1, Math.floor(c / COLS) + r);
  const c0 = Math.max(0, (c % COLS) - r), c1 = Math.min(COLS - 1, (c % COLS) + r);
  return pos(r0, c0, r1 - r0 + 1, c1 - c0 + 1);
};

export function Board({
  marks = [], target = null, frame = false, selected = null, onPick, coords = false, mine = null, className = '', labelPoints = false,
}: {
  marks?: BoardMark[];
  target?: number | null;
  frame?: boolean;
  selected?: number | null;
  onPick?: (i: number) => void;
  coords?: boolean;
  /** The clue-giver's own target on their phone: a quiet outline, never a reveal. */
  mine?: number | null;
  className?: string;
  labelPoints?: boolean;
}) {
  const taken = new Set(marks.map((m) => m.marker.cell));
  const grid = (
    <div className="board" role={onPick ? 'grid' : 'img'} aria-label={onPick ? 'Colour board, 30 columns by 16 rows' : 'The colour board'}
      onClick={onPick ? (e) => { const i = Number((e.target as HTMLElement).closest<HTMLElement>('[data-i]')?.dataset.i); if (Number.isInteger(i)) onPick(i); } : undefined}>
      {BOARD.map((c) => (
        <i key={c.i} data-i={c.i} className={`cell${taken.has(c.i) ? ' taken' : ''}`} style={{ background: c.hex }}
          {...(onPick ? { role: 'gridcell', 'aria-label': c.id, 'aria-selected': selected === c.i } : {})} />
      ))}
      <AnimatePresence>
        {frame && target !== null && (
          <motion.div key={`ring-${target}`} className="zone ring1" style={span(target, 2)} initial={{ opacity: 0, scale: 1.4 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.5, ease, delay: 1.05 }} aria-hidden />
        )}
        {frame && target !== null && (
          <motion.div key={`frame-${target}`} className="zone frame" style={span(target, 1)} initial={{ opacity: 0, scale: 1.8 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.55, ease, delay: 0.8 }} aria-hidden />
        )}
        {target !== null && (
          // A beat of silence, then the target lands.
          <motion.div key={`target-${target}`} className="zone target" style={span(target, 0)} initial={{ opacity: 0, scale: 3 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.45, ease, delay: 0.35 }} aria-hidden>
            {frame && <span className={`zone-tag${Math.floor(target / COLS) < 2 ? ' below' : ''}`}>TARGET</span>}
          </motion.div>
        )}
      </AnimatePresence>
      {frame && target !== null && marks.length > 0 && (
        // How far each guess landed: a thread from marker to target, drawn after the frame settles.
        <svg className="threads" viewBox={`0 0 ${COLS} ${ROWS}`} preserveAspectRatio="none" aria-hidden>
          {marks.map((m, k) => {
            const [x1, y1, x2, y2] = [(m.marker.cell % COLS) + 0.5, Math.floor(m.marker.cell / COLS) + 0.5, (target % COLS) + 0.5, Math.floor(target / COLS) + 0.5];
            return <motion.path key={`${m.marker.key}-${m.marker.round}`} d={`M${x1} ${y1}L${x2} ${y2}`} initial={{ pathLength: 0, opacity: 0 }} animate={{ pathLength: 1, opacity: 1 }} transition={{ delay: 1.4 + k * 0.08, duration: 0.6, ease }} />;
          })}
        </svg>
      )}
      {mine !== null && <div className="zone mine" style={span(mine, 0)} aria-hidden />}
      {selected !== null && <div className="zone selected" style={span(selected, 0)} aria-hidden />}
      <AnimatePresence>
        {marks.map((m) => (
          <motion.div key={`${m.marker.key}-${m.marker.round}`} className="pin" style={span(m.marker.cell, 0)}
            initial={{ opacity: 0, y: '-60%', scale: 1.6 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, scale: 0.4 }} transition={spring}>
            <Mark look={m.look} size="86%" second={m.marker.round === 1} />
            {labelPoints && m.marker.points !== null && (
              <motion.b className={`pts p${m.marker.points}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 2, ...spring }}>
                {m.marker.points ? `+${m.marker.points}` : '0'}
              </motion.b>
            )}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
  if (!coords) return <div className={`board-wrap ${className}`}>{grid}</div>;
  return (
    <div className={`board-wrap coords plate ${className}`}>
      <div className="axis cols" aria-hidden>{Array.from({ length: COLS }, (_, k) => <span key={k}>{k + 1}</span>)}</div>
      <div className="axis rows" aria-hidden>{ROW_LABELS.split('').map((l) => <span key={l}>{l}</span>)}</div>
      {grid}
    </div>
  );
}

/** Markers of one turn as board marks. */
export function marksOf(state: StateMsg, markers: Marker[]): BoardMark[] {
  return markers.map((m) => ({ marker: m, look: lookOf(state, m.key) }));
}

/** A number that counts up to its value. */
export function Count({ to, ms = 900 }: { to: number; ms?: number }) {
  const [v, setV] = useState(to);
  const from = useRef(to);
  useEffect(() => {
    const start = performance.now(), a = from.current;
    if (a === to || matchMedia('(prefers-reduced-motion: reduce)').matches) { setV(to); from.current = to; return; }
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / ms);
      setV(Math.round(a + (to - a) * (1 - (1 - k) ** 3)));
      if (k < 1) raf = requestAnimationFrame(step); else from.current = to;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [to, ms]);
  return <>{v}</>;
}

/** A colour chip with its printed coordinate, the way an atlas labels a sample. */
export function Swatch({ i, big = false }: { i: number; big?: boolean }) {
  const c = BOARD[i];
  return (
    <span className={`swatch-chip${big ? ' big' : ''}`}>
      <i style={{ background: c.hex }} />
      <span className="mono">{c.id}</span>
    </span>
  );
}
