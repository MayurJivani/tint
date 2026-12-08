// Hand-made graphic devices: stars, scribbles, brush underlines, registration marks, splats and stickers.
// Decoration only: every piece is aria-hidden and never sits on top of a control.

type Art = { className?: string; style?: React.CSSProperties };
const svg = (vb: string, body: React.ReactNode, { className = '', style }: Art, extra = '') => (
  <svg className={`art ${extra} ${className}`} viewBox={vb} style={style} aria-hidden focusable="false">{body}</svg>
);

/** A wonky five-point star, drawn fast with a marker. */
export const Star = (p: Art) => svg('0 0 100 100', <path d="M51 5 61 37l35-2-28 22 12 36-29-21-27 23 9-36L5 38l37-1Z" fill="currentColor" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" />, p, 'star');

/** An outlined star doodle. */
export const StarLine = (p: Art) => svg('0 0 100 100', <path d="M50 8 60 39l33-1-27 20 11 33-28-20-26 21 9-34L7 39l35-2Z" fill="none" stroke="currentColor" strokeWidth="5" strokeLinejoin="round" strokeLinecap="round" />, p);

export const Scribble = (p: Art) => svg('0 0 160 50', <path d="M4 34c10-22 18-26 22-8s10 18 18-6 14-20 18 2 12 18 20-6 14-16 18 4 12 14 20-8 12-12 16 4 8 10 18-6" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />, p);

/** A dry-brush underline: two passes, the second thinner. */
export const Brush = (p: Art) => svg('0 0 200 24', <><path d="M3 13c38-7 95-10 194-5" fill="none" stroke="currentColor" strokeWidth="8" strokeLinecap="round" /><path d="M14 20c50-4 104-5 170-2" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" opacity=".8" /></>, p);

/** A printer's registration mark. */
export const Reg = (p: Art) => svg('0 0 40 40', <><circle cx="20" cy="20" r="10" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M20 2v36M2 20h36" stroke="currentColor" strokeWidth="1.5" /></>, p);

/** A paint splat with two drips. */
export const Splat = (p: Art) => svg('0 0 120 120', <path d="M60 14c8 0 9 14 17 14s14-12 21-6-4 16 2 22 18 2 18 11-14 8-14 16 9 16 2 21-14-6-20 0-2 22-12 22-4-18-12-19-16 12-23 6 4-16-2-22-17 0-17-9 14-9 12-17-14-12-8-19 16 3 21-3 4-21 15-21Zm52 72c3 0 4 6 4 12s-2 9-4 9-4-3-4-9 1-12 4-12ZM18 96c3 0 3 4 3 8s-1 6-3 6-3-2-3-6 0-8 3-8Z" fill="currentColor" />, p);

/** A sticker burst for shouting numbers. */
export function Burst({ children, className = '', style }: Art & { children?: React.ReactNode }) {
  const pts = Array.from({ length: 28 }, (_, k) => {
    const a = (k / 28) * Math.PI * 2, r = k % 2 ? 40 : 50;
    return `${(50 + r * Math.cos(a)).toFixed(1)},${(50 + r * Math.sin(a)).toFixed(1)}`;
  }).join(' ');
  return (
    <span className={`burst ${className}`} style={style}>
      <svg viewBox="0 0 100 100" aria-hidden focusable="false"><polygon points={pts} fill="currentColor" /></svg>
      <span className="burst-in">{children}</span>
    </span>
  );
}

/** A hand-drawn arrow, for annotations. */
export const Arrow = (p: Art) => svg('0 0 80 60', <path d="M6 8c18 4 40 14 54 38m0 0-2-16m2 16-15-4" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />, p);

/** A slow ticker of slogans. Pauses for reduced motion via CSS. */
export function Ticker({ words, className = '' }: { words: string[]; className?: string }) {
  const run = [...words, ...words];
  return (
    <div className={`ticker ${className}`} aria-hidden>
      <div className="ticker-run">{run.map((w, k) => <span key={k}>{w}<Star className="ticker-star" /></span>)}</div>
    </div>
  );
}

/** A browser-window frame: title bar with three dots and a filename. */
export function Window({ title, children, className = '', style }: Art & { title: string; children: React.ReactNode }) {
  return (
    <div className={`window ${className}`} style={style}>
      <div className="window-bar"><i /><i /><i /><span>{title}</span></div>
      <div className="window-body">{children}</div>
    </div>
  );
}
