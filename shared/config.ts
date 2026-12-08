import { z } from 'zod';
import { THEME_IDS, type Theme } from './cards.ts';

/** Marker inks: picked to read on any square thanks to a two-tone outline, and named so no one relies on hue alone. */
export const INKS = [
  { hex: '#F2F1EC', name: 'Chalk' }, { hex: '#141414', name: 'Ink' }, { hex: '#E4372C', name: 'Signal' }, { hex: '#F5C400', name: 'Taxi' },
  { hex: '#1F7A4D', name: 'Fern' }, { hex: '#2B5FE3', name: 'Cobalt' }, { hex: '#8E3FD0', name: 'Violet' }, { hex: '#FF7BC2', name: 'Bubble' },
  { hex: '#16C7C7', name: 'Lagoon' }, { hex: '#8A5A2B', name: 'Walnut' },
] as const;
export const SHAPES = ['circle', 'square', 'diamond', 'triangle', 'hexagon', 'star', 'cross', 'pill', 'drop', 'ring'] as const;
export type Shape = (typeof SHAPES)[number];

const Team = z.object({
  name: z.string().trim().min(1).max(16).regex(/^[\p{L}\p{N} !?.&'-]+$/u, 'Letters, numbers and spaces only.'),
  ink: z.number().int().min(0).max(INKS.length - 1),
  shape: z.enum(SHAPES),
});

export const ConfigSchema = z.object({
  mode: z.enum(['solo', 'teams']),
  teams: z.array(Team).min(2).max(4),
  maxPlayers: z.number().int().min(3).max(10),
  rules: z.object({ banBasic: z.boolean(), banPosition: z.boolean(), noRepeat: z.boolean() }),
  /** A second guess may go back on the player's own first square. Off in the original game. */
  sameSquare: z.boolean(),
  tiebreak: z.boolean(),
  revealSeconds: z.number().int().min(5).max(60),
  themes: z.array(z.enum(THEME_IDS as [Theme, ...Theme[]])).min(1),
  /** Row letters and column numbers around the TV board. */
  coords: z.boolean(),
  spectators: z.boolean(),
  sound: z.boolean(),
  motion: z.enum(['full', 'reduced']),
});
export type Config = z.infer<typeof ConfigSchema>;

export const DEFAULT_TEAMS: Config['teams'] = [
  { name: 'Warm', ink: 2, shape: 'circle' },
  { name: 'Cool', ink: 5, shape: 'square' },
  { name: 'Dusk', ink: 6, shape: 'diamond' },
  { name: 'Dawn', ink: 3, shape: 'triangle' },
];

export const DEFAULT_CONFIG: Config = {
  mode: 'solo',
  teams: DEFAULT_TEAMS.slice(0, 2),
  maxPlayers: 10,
  rules: { banBasic: true, banPosition: true, noRepeat: true },
  sameSquare: false,
  tiebreak: true,
  revealSeconds: 15,
  themes: [...THEME_IDS],
  coords: true,
  spectators: true,
  sound: true,
  motion: 'full',
};

export const MIN_PLAYERS = 3;
export const MIN_PER_TEAM = 2;
export const MAX_TIEBREAKS = 3;
/** The original structure: small groups give clues twice each, big groups once. */
export const cluesEach = (players: number) => (players <= 6 ? 2 : 1);
