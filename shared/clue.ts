// Clue rules. The server runs these on every clue; the phone runs the same code to warn while typing.

export const BASIC_COLOURS = ['red', 'blue', 'green', 'purple', 'pink', 'yellow', 'orange', 'brown', 'white', 'black', 'grey', 'gray'];
// "reddish", "bluey", "greener", "pinks": still the basic name.
const STEMS = [...BASIC_COLOURS, 'blu', 'whit', 'purpl', 'orang'];
const SUFFIX = /^(s|es|ish|dish|gish|nish|y|ey|er|der|ner|est|dest|ness)?$/;

const POSITION = new Set([
  'left', 'right', 'top', 'bottom', 'up', 'down', 'upper', 'lower', 'corner', 'column', 'row', 'middle', 'centre', 'center',
  'edge', 'above', 'below', 'beside', 'near', 'next', 'square', 'grid', 'board', 'cell', 'north', 'south', 'east', 'west',
]);
/** Directions relative to the board or to earlier guesses, not descriptions of a colour. */
const RELATIVE = new Set([
  'lighter', 'darker', 'brighter', 'duller', 'paler', 'deeper', 'warmer', 'cooler', 'higher', 'more', 'less', 'closer',
  'further', 'farther', 'same', 'again', 'opposite', 'between', 'there', 'here', 'that', 'this', 'not',
]);
const NUMBERS = new Set(['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'first', 'second', 'third', 'last']);

export interface ClueRules {
  /** No red, blue, green and the other basic names. */
  banBasic: boolean;
  /** No coordinates, numbers, positions or directions. */
  banPosition: boolean;
  /** No clue the game has already heard. */
  noRepeat: boolean;
}

export const normalClue = (t: string) => t.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
const WORD = /^\p{L}[\p{L}'’-]*$/u;

/** Readable reason a clue breaks the rules, or null. `words` is 1 for the first clue and 2 for the second. */
export function clueProblem(text: string, words: 1 | 2, rules: ClueRules, used: string[] = []): string | null {
  const clue = normalClue(text);
  if (!clue) return 'Type a clue first.';
  if (clue.length > 40) return 'Keep it shorter than that.';
  const parts = clue.split(' ');
  if (/\d/.test(clue)) return 'No numbers: they point at the grid.';
  if (parts.length !== words) return words === 1 ? 'One word only. Save the second for later.' : 'Exactly two words this time.';
  if (!parts.every((w) => WORD.test(w))) return 'Letters only, please.';
  const pieces = parts.flatMap((w) => w.split('-')).map((w) => w.replace(/['’]s?$/, '')).filter(Boolean);
  if (rules.banBasic) {
    const hit = pieces.find((w) => STEMS.some((b) => w.startsWith(b) && SUFFIX.test(w.slice(b.length))));
    if (hit) return `"${hit}" is a basic colour name. Find another way in.`;
  }
  if (rules.banPosition) {
    if (words === 1 && /^[a-p]$/.test(clue)) return 'That looks like a coordinate.';
    const hit = pieces.find((w) => POSITION.has(w) || RELATIVE.has(w) || NUMBERS.has(w));
    if (hit) return `"${hit}" points at the board, not at a colour.`;
  }
  if (rules.noRepeat && used.includes(clue)) return 'Someone already used that clue this game.';
  return null;
}
