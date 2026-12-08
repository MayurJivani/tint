// The board: 30 columns by 16 rows, 480 fixed colours. This file is the only source of colour truth.
// Hue runs across 28 columns in even OKLCH steps, lightness down the rows, and the last two columns
// are a warm grey and a true grey. Chroma is pushed to the edge of sRGB at every cell, then eased off
// in the darkest rows so they turn into browns, olives, slates and plums instead of murk.
// Every value is in sRGB gamut and stored as hex, which CSS treats as sRGB on every display.

export const COLS = 30;
export const ROWS = 16;
export const CELLS = COLS * ROWS;
export const ROW_LABELS = 'ABCDEFGHIJKLMNOP';
const HUES = 28;

export interface Cell {
  /** 0..479, row-major. The only thing that crosses the wire. */
  i: number;
  row: number;
  col: number;
  /** Printed coordinate, e.g. "C14". Unique, and used as the cell's id. */
  id: string;
  hex: string;
  /** OKLab, for colour-distance stats in the recap. Never used for scoring. */
  lab: [number, number, number];
}

function oklabToLinear(L: number, a: number, b: number): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const inGamut = (rgb: number[]) => rgb.every((v) => v >= -1e-7 && v <= 1 + 1e-7);
const lch = (L: number, C: number, h: number) => oklabToLinear(L, C * Math.cos((h * Math.PI) / 180), C * Math.sin((h * Math.PI) / 180));

/** The most chroma sRGB can show at this lightness and hue. */
function maxChroma(L: number, h: number) {
  let lo = 0, hi = 0.4;
  for (let k = 0; k < 24; k++) {
    const mid = (lo + hi) / 2;
    if (inGamut(lch(L, mid, h))) lo = mid; else hi = mid;
  }
  return lo;
}

const encode = (v: number) => {
  const c = Math.min(1, Math.max(0, v));
  return Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055));
};
const hexOf = (rgb: number[]) => '#' + rgb.map((v) => encode(v).toString(16).padStart(2, '0')).join('').toUpperCase();

function linearToOklab([r, g, b]: number[]): [number, number, number] {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}
const decode = (n: number) => { const c = n / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const labOfHex = (hex: string) => linearToOklab([1, 3, 5].map((k) => decode(parseInt(hex.slice(k, k + 2), 16))));

const lightness = (row: number) => 0.87 - (row * 0.53) / (ROWS - 1);
const chroma = (row: number, h: number) => {
  const L = lightness(row);
  const ease = row <= 9 ? 0.98 : 0.98 - ((row - 9) / (ROWS - 1 - 9)) * 0.14;
  // Pastels stay pastel: the cap opens up row by row.
  return Math.min(maxChroma(L, h) * ease, 0.095 + row * 0.022, 0.22);
};

/** Hue per column, spaced by how far apart the colours look across the whole column, not by equal degrees. */
const HUE_AT: number[] = (() => {
  const fine = 720;
  const hues = Array.from({ length: fine }, (_, k) => 25 + (k * 360) / fine);
  const at = (h: number) => Array.from({ length: ROWS }, (_, r) => {
    const C = chroma(r, h);
    return [C * Math.cos((h * Math.PI) / 180), C * Math.sin((h * Math.PI) / 180)];
  });
  const cols = hues.map(at);
  const len = [0];
  for (let k = 1; k <= fine; k++) {
    const a = cols[k - 1], b = cols[k % fine];
    len.push(len[k - 1] + a.reduce((n, p, r) => n + Math.hypot(p[0] - b[r][0], p[1] - b[r][1]), 0));
  }
  const total = len[fine];
  return Array.from({ length: HUES }, (_, c) => {
    const want = (c * total) / HUES;
    const k = len.findIndex((v) => v >= want);
    return hues[Math.max(0, k)] % 360;
  });
})();

function colour(row: number, col: number): string {
  if (col >= HUES) {
    // Neutrals reach further: near white to near black.
    const L = 0.96 - (row * 0.76) / (ROWS - 1);
    return hexOf(lch(L, col === HUES ? 0.022 : 0, 70));
  }
  const h = HUE_AT[col];
  return hexOf(lch(lightness(row), chroma(row, h), h));
}

export const BOARD: readonly Cell[] = Array.from({ length: CELLS }, (_, i) => {
  const row = Math.floor(i / COLS), col = i % COLS;
  const hex = colour(row, col);
  return { i, row, col, id: `${ROW_LABELS[row]}${col + 1}`, hex, lab: labOfHex(hex) };
});

export const cellById = (id: string) => BOARD.find((c) => c.id === id.toUpperCase()) ?? null;
export const isCell = (i: unknown): i is number => Number.isInteger(i) && (i as number) >= 0 && (i as number) < CELLS;

// ---- Scoring geometry: grid coordinates only, never pixels or colour values. --------------------------------

/** Squares between two cells, counting diagonals as one step. */
export const steps = (a: number, b: number) =>
  Math.max(Math.abs(Math.floor(a / COLS) - Math.floor(b / COLS)), Math.abs((a % COLS) - (b % COLS)));

/** 3 on the target, 2 inside the 3x3 frame, 1 in the ring just outside it, 0 beyond. */
export const guessPoints = (guess: number, target: number) => [3, 2, 1][steps(guess, target)] ?? 0;
export const inFrame = (guess: number, target: number) => steps(guess, target) <= 1;

/** Perceptual distance in OKLab, for the recap only. */
export const deltaE = (a: number, b: number) => Math.hypot(...BOARD[a].lab.map((v, k) => v - BOARD[b].lab[k]));
