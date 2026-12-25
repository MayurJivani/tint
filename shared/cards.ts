// Colour cards: four target squares each, all drawn from the board. Original deck, generated once from a
// fixed seed so every server and every test deals from the same 200 cards.
import { BOARD, COLS, ROWS, steps } from './board.ts';

export const THEMES = {
  spectrum: { name: 'Spectrum', rows: [2, 12], difficulty: 2 },
  pastel: { name: 'Pastel', rows: [0, 4], difficulty: 3 },
  vivid: { name: 'Vivid', rows: [4, 9], difficulty: 1 },
  shade: { name: 'Shade', rows: [10, 15], difficulty: 2 },
  neutral: { name: 'Neutral', rows: [9, 15], difficulty: 3 },
} as const;
export type Theme = keyof typeof THEMES;
export const THEME_IDS = Object.keys(THEMES) as Theme[];

export interface ColourCard {
  id: string;
  theme: Theme;
  /** 1 easy to 3 hard. */
  difficulty: 1 | 2 | 3;
  /** Four board cells, by index. */
  targets: [number, number, number, number];
}

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The second batch is drawn after the first, so the original 120 cards keep their ids and targets.
const BATCHES = [[0, 24], [24, 40]] as const;
const HUE_COLS = COLS - 2;

function build(): ColourCard[] {
  const rand = mulberry32(0x71e7);
  const pick = (a: number, b: number) => a + Math.floor(rand() * (b - a + 1));
  const cards: ColourCard[] = [];
  for (const [from, to] of BATCHES) for (const theme of THEME_IDS) {
    const [lo, hi] = THEMES[theme].rows;
    for (let k = from; k < to; k++) {
      // One target per quarter of the hue wheel, so the four never sit together.
      const sector = (s: number) => pick(Math.round((s * HUE_COLS) / 4), Math.round(((s + 1) * HUE_COLS) / 4) - 1);
      let targets: number[];
      // Redraw until no two targets share a scoring frame.
      do {
        let cols = [0, 1, 2, 3].map(sector);
        let rows = cols.map(() => pick(lo, hi));
        if (theme === 'neutral') {
          // Two greys at different heights, two muted dark colours from opposite halves of the wheel.
          const g = pick(0, ROWS - 4);
          cols = [HUE_COLS, HUE_COLS + 1, sector(k % 2), sector(2 + (k % 2))];
          rows = [g, pick(g + 3, ROWS - 1), pick(lo, hi), pick(lo, hi)];
        }
        targets = rows.map((r, j) => r * COLS + cols[j]);
      } while (targets.some((a, j) => targets.some((b, m) => m > j && steps(a, b) < 3)));
      cards.push({
        id: `${theme.slice(0, 2).toUpperCase()}${String(k + 1).padStart(2, '0')}`,
        theme,
        difficulty: THEMES[theme].difficulty,
        targets: targets as ColourCard['targets'],
      });
    }
  }
  return cards;
}

export const CARDS: readonly ColourCard[] = build();
export const cardById = (id: string) => CARDS.find((c) => c.id === id) ?? null;
export const cardColours = (c: ColourCard) => c.targets.map((i) => BOARD[i]);
