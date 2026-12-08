// Every sound is synthesised with WebAudio: original, nothing to license or download.
// Glassy and quiet: a lab instrument, not an arcade. Audio starts only after the first tap or key.
import { pref, savePref } from './net.ts';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let muted = pref('muted', false);
const listeners = new Set<() => void>();

function audio() {
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.6;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

export const isMuted = () => muted;
export function setMuted(m: boolean) {
  muted = m;
  savePref('muted', m);
  if (master && ctx) master.gain.setTargetAtTime(m ? 0 : 0.6, ctx.currentTime, 0.05);
  listeners.forEach((f) => f());
}
export const onMuted = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

function tone(freq: number, { at = 0, dur = 0.3, type = 'sine' as OscillatorType, gain = 0.2, slide = 0 } = {}) {
  const a = audio();
  if (!a || !master || muted) return;
  const t = a.currentTime + at;
  const o = a.createOscillator(), g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.05);
}

/** A struck glass: a fundamental and an inharmonic partial. */
const glass = (f: number, at = 0, gain = 0.14) => { tone(f, { at, dur: 0.5, gain }); tone(f * 2.76, { at, dur: 0.22, gain: gain * 0.35 }); };

export const sfx = {
  tap: () => tone(1800, { dur: 0.03, gain: 0.05, type: 'triangle' }),
  join: () => { glass(660); glass(990, 0.08, 0.1); },
  /** A swatch picked off the card: a paper flick and a small chime. */
  pick: () => { tone(2400, { dur: 0.025, gain: 0.06, type: 'square', slide: -1600 }); glass(1175, 0.02, 0.06); },
  /** A marker set down on the board. */
  place: () => { tone(220, { dur: 0.08, gain: 0.18, type: 'triangle', slide: -60 }); glass(1320, 0.02, 0.07); },
  /** A clue arrives. */
  clue: () => { glass(523); glass(784, 0.12); },
  /** The target is uncovered: a rising arpeggio that lands on the frame. */
  reveal: () => { [392, 523, 659, 784].forEach((f, k) => glass(f, k * 0.09, 0.12)); tone(98, { at: 0.36, dur: 0.6, gain: 0.25 }); },
  point: (n: number) => glass(880 + n * 110, 0, 0.08),
  victory: () => {
    [523, 659, 784, 1047, 1319].forEach((f, k) => glass(f, k * 0.11, 0.12));
    [523, 784, 1047].forEach((f) => tone(f, { at: 0.6, dur: 1.6, gain: 0.05 }));
  },
};

addEventListener('pointerdown', () => audio(), { once: true });
addEventListener('keydown', () => audio(), { once: true });
