/** Characters that change how text looks without being seen: control
 * characters, bidirectional overrides and isolates (the "Trojan Source"
 * trick that shows code in a different order than it runs), zero-width
 * characters, line and paragraph separators, the byte-order mark. An approval
 * card shows them as visible `<U+XXXX>` marks, so what the card shows is what
 * is executed; a path containing one is refused before a card is shown. */

// Tab and newline are kept in multi-line text (file content, a diff, a commit
// message); everything else in this class is revealed.
// Code point ranges, written as numbers so the source holds no such character.
const RANGES: Array<[number, number]> = [
  [0x7f, 0x9f], [0xad, 0xad], [0x61c, 0x61c], [0x180e, 0x180e], [0x200b, 0x200f],
  [0x2028, 0x202e], [0x2060, 0x2069], [0xfeff, 0xfeff],
];
const hex = (code: number): string => `\\u${code.toString(16).padStart(4, '0')}`;
const CLASS = RANGES.map(([from, to]) => (from === to ? hex(from) : `${hex(from)}-${hex(to)}`)).join('');
const HIDDEN_IN_TEXT = new RegExp(`[\\u0000-\\u0008\\u000b-\\u001f${CLASS}]`, 'g');
const HIDDEN_IN_LINE = new RegExp(`[\\u0000-\\u001f${CLASS}]`, 'g');

const mark = (char: string): string => `<U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}>`;

/** One-line values (a path, a name): every hidden character, newlines too. */
export function revealInLine(value: string): string {
  return value.replace(HIDDEN_IN_LINE, mark);
}

/** Multi-line values: hidden characters except tab and newline. */
export function revealInText(value: string): string {
  return value.replace(HIDDEN_IN_TEXT, mark);
}

/** Whether a one-line value contains a hidden character. */
export function hasHiddenInLine(value: string): boolean {
  HIDDEN_IN_LINE.lastIndex = 0;
  const found = HIDDEN_IN_LINE.test(value);
  HIDDEN_IN_LINE.lastIndex = 0;
  return found;
}
