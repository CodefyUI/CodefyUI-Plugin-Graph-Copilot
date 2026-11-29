/** Characters that change how text looks without being seen, chosen by
 * Unicode property rather than by a hand-written list:
 *
 * - controls (Cc), format characters (Cf: bidirectional overrides and
 *   isolates, the "Trojan Source" trick that shows code in a different order
 *   than it runs, zero-width characters, the byte-order mark, interlinear
 *   annotation, tag characters, shorthand and musical format controls),
 * - every Default_Ignorable_Code_Point (variation selectors, the combining
 *   grapheme joiner, Hangul fillers, Khmer inherent vowels, Mongolian
 *   selectors, reserved ignorables),
 * - line and paragraph separators (Zl, Zp) and every space other than the
 *   ASCII space (Zs: no-break, en, em, ideographic and other spaces); in
 *   multi-line text (file content, a diff, a commit message) U+3000
 *   IDEOGRAPHIC SPACE is shown as itself, because Chinese prose uses it for
 *   indents and full-width spacing; in one-line values (a path, a name) it
 *   is a mark, and a path with it is refused,
 * - private-use (Co), unassigned (Cn) and lone surrogate (Cs) code points,
 *   which a font draws as anything or nothing,
 * - U+2800 BRAILLE PATTERN BLANK, a letter that draws as nothing.
 *
 * An approval card shows each as a `<U+XXXX>` mark. So that a mark cannot
 * be imitated by content, a literal `<` that is followed by `U+` (or `u+`)
 * is itself shown as the mark `<U+003C>`: in the shown text every `<U+`
 * starts a mark, and two different values never look the same.
 *
 * A write path containing any hidden character is refused before a card is
 * shown (`hasHiddenInLine`): zero-width joiners and variation selectors too,
 * so an emoji sequence cannot be part of a path; in shown content they are
 * revealed instead. */

// Property escapes need the `u` flag; written with escapes so the source
// holds no such character.
const HIDDEN = String.raw`\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Zs}\p{Co}\p{Cn}\p{Cs}\p{Default_Ignorable_Code_Point}⠀`;
const REVEAL = new RegExp(String.raw`[${HIDDEN}]|<(?=[Uu]\+)`, 'gu');
const HIDDEN_ONE = new RegExp(`[${HIDDEN}]`, 'u');

const mark = (char: string): string => `<U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}>`;

function reveal(value: string, keepLines: boolean): string {
  return value.replace(REVEAL, (char) => {
    if (char === ' ') return char;
    if (keepLines && (char === '\t' || char === '\n' || char === '\u3000')) return char;
    return mark(char);
  });
}

/** One-line values (a path, a name): every hidden character, newlines too. */
export function revealInLine(value: string): string {
  return reveal(value, false);
}

/** Multi-line values (file content, a diff, a commit message): every hidden
 * character except tab, newline and U+3000 IDEOGRAPHIC SPACE. */
export function revealInText(value: string): string {
  return reveal(value, true);
}

/** Whether a one-line value contains a hidden character (the ASCII space is
 * not one). */
export function hasHiddenInLine(value: string): boolean {
  for (const char of value) {
    if (char !== ' ' && HIDDEN_ONE.test(char)) return true;
  }
  return false;
}
