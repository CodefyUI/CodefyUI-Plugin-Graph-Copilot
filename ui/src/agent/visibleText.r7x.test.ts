/** R7 cross-review (Copilot 0.7.1): what a card shows is unambiguous.
 * Two different raw values never produce the same shown text, and every
 * character that can change how text is read, by Unicode property, is shown
 * as a mark (and refused in a write path). */
import { describe, expect, it } from 'vitest';
import { hasHiddenInLine, revealInLine, revealInText } from './visibleText';
import { writeRefusal } from './projectFiles';

const cp = (code: number) => String.fromCodePoint(code);

/** Reads shown text back: every `<U+XXXX>` is one code point. Only defined
 * if every `<U+` in shown text starts a mark, which is the property. */
function unreveal(shown: string): string {
  return shown.replace(/<U\+([0-9A-F]{4,6})>/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)));
}

// The reviewer's list of code points the 0.7.0 hand-written class missed.
const REPORTED: Array<[number, string]> = [
  [0x034f, 'combining grapheme joiner'],
  [0x115f, 'Hangul choseong filler'], [0x1160, 'Hangul jungseong filler'],
  [0x17b4, 'Khmer inherent vowel'], [0x17b5, 'Khmer inherent vowel'],
  [0x180b, 'Mongolian variation selector'], [0x180c, 'Mongolian variation selector'],
  [0x180d, 'Mongolian variation selector'], [0x180f, 'Mongolian variation selector'],
  [0x206a, 'deprecated format'], [0x206b, 'deprecated format'], [0x206c, 'deprecated format'],
  [0x206d, 'deprecated format'], [0x206e, 'deprecated format'], [0x206f, 'deprecated format'],
  [0x2800, 'Braille pattern blank'],
  [0x3164, 'Hangul filler'], [0xffa0, 'halfwidth Hangul filler'],
  [0xfe00, 'variation selector 1'], [0xfe0f, 'variation selector 16'],
  [0xfff9, 'interlinear annotation anchor'], [0xfffa, 'interlinear annotation separator'],
  [0xfffb, 'interlinear annotation terminator'],
  [0x1bca0, 'shorthand format'], [0x1bca3, 'shorthand format'],
  [0x1d173, 'musical format'], [0x1d17a, 'musical format'],
  [0xe0000, 'reserved tag'], [0xe0001, 'language tag'], [0xe0020, 'tag space'],
  [0xe0041, 'tag A'], [0xe007f, 'cancel tag'],
  [0xe0100, 'variation selector 17'], [0xe01ef, 'variation selector 256'],
  // Also by property: the ones 0.7.0 had, and spaces that look like a space.
  [0x202e, 'right-to-left override'], [0x2066, 'left-to-right isolate'], [0x200b, 'zero-width space'],
  [0x200c, 'zero-width non-joiner'], [0x200d, 'zero-width joiner'], [0xfeff, 'byte-order mark'],
  [0x00ad, 'soft hyphen'], [0x061c, 'Arabic letter mark'], [0x2028, 'line separator'],
  [0x2029, 'paragraph separator'], [0x00a0, 'no-break space'], [0x2002, 'en space'],
[0x000d, 'carriage return'], [0x0085, 'next line'],
  [0xe000, 'private use'], [0xd800, 'lone surrogate'], [0x0378, 'unassigned'],
];

describe('R7x: the hidden set is by Unicode property', () => {
  const rows = REPORTED.map(([code, name]) => [code.toString(16).toUpperCase().padStart(4, '0'), name, code] as const);
  it.each(rows)('U+%s (%s) is revealed and refused in a path', (_hex, _name, code) => {
    const char = cp(code);
    const mark = `<U+${code.toString(16).toUpperCase().padStart(4, '0')}>`;
    expect(revealInLine(`a${char}b`)).toBe(`a${mark}b`);
    expect(revealInText(`a${char}b`)).toBe(`a${mark}b`);
    expect(hasHiddenInLine(`notes/a${char}.md`)).toBe(true);
    expect(writeRefusal(`notes/a${char}.md`)).toMatch(/hidden character/);
  });

  it('U+3000 is itself in multi-line text, a mark in one line, and refused in a path', () => {
    const IDEO = cp(0x3000);
    expect(revealInText(`a${IDEO}b`)).toBe(`a${IDEO}b`);
    expect(revealInLine(`a${IDEO}b`)).toBe('a<U+3000>b');
    expect(hasHiddenInLine(`notes/a${IDEO}.md`)).toBe(true);
    expect(writeRefusal(`notes/a${IDEO}.md`)).toMatch(/hidden character/);
  });

  it('a short Chinese paragraph with ideographic spaces shows no marks', () => {
    const IDEO = cp(0x3000);
    const text = `${IDEO}${IDEO}今天整理訓練流程。${IDEO}先載入資料，再正規化。\n${IDEO}${IDEO}最後執行並檢查準確率。\n`;
    expect(revealInText(text)).toBe(text);
    expect(revealInText(text)).not.toContain('<U+');
  });

  it('keeps tab and newline in multi-line text, reveals them in one line', () => {
    expect(revealInText('a\tb\nc')).toBe('a\tb\nc');
    expect(revealInLine('a\tb\nc')).toBe('a<U+0009>b<U+000A>c');
  });

  it('leaves ordinary text alone: ASCII space, CJK, accents, emoji without selectors', () => {
    for (const text of ['plain text', '中文 筆記.md', 'café é', 'emoji 😀', 'a < b, x+1, U+ alone', '<u+', '<U']) {
      if (/<[Uu]\+/.test(text)) continue;
      expect(revealInLine(text)).toBe(text);
      expect(hasHiddenInLine(text)).toBe(false);
    }
    expect(writeRefusal('notes/my notes 中文.md')).toBeNull();
  });
});

describe('R7x: shown text is injective', () => {
  it('the reviewer\'s two files no longer show the same card text', () => {
    const a = 'allow = "admin<U+200B>"\n' + `deny = "admin${cp(0x200b)}"\n`;
    const b = `allow = "admin${cp(0x200b)}"\n` + 'deny = "admin<U+200B>"\n';
    expect(revealInText(a)).not.toBe(revealInText(b));
    expect(revealInText(a)).toBe('allow = "admin<U+003C>U+200B>"\ndeny = "admin<U+200B>"\n');
    expect(revealInLine(`x<U+202E>`)).not.toBe(revealInLine(`x${cp(0x202e)}`));
    expect(revealInLine('x<u+202e>')).toBe('x<U+003C>u+202e>');
  });

  it('every shown text reads back to its raw value (exhaustive over small pieces)', () => {
    // Pieces that can form, or touch, a mark: literal marks, their parts,
    // the hidden characters they name, tab and newline.
    const alphabet = ['<U+200B>', '<', 'U+', 'u+', '200B>', cp(0x200b), cp(0x202e), cp(0x3000), '<U+3000>', '\n', '\t'];
    const seen = new Map<string, string>();
    const walk = (prefix: string, depth: number) => {
      for (const mode of [revealInLine, revealInText]) {
        const shown = mode(prefix);
        expect(unreveal(shown)).toBe(prefix);
      }
      const shown = revealInText(prefix);
      const other = seen.get(shown);
      if (other !== undefined) expect(other).toBe(prefix);
      seen.set(shown, prefix);
      if (depth === 0) return;
      for (const char of alphabet) walk(prefix + char, depth - 1);
    };
    walk('', 4);
    expect(seen.size).toBeGreaterThan(10_000);
  });
});

describe('R7x S1: a line-ending change is a visible change on the card', () => {
  it('CRLF to LF, a lone CR and a trailing newline each show a changed line', async () => {
    const { lineDiff } = await import('./projectFiles');
    expect(revealInText(lineDiff('a\r\nb\r\n', 'a\nb\n')!)).toBe('- a<U+000D>\n- b<U+000D>\n+ a\n+ b\n  ');
    expect(revealInText(lineDiff('x = 1\n', 'x = 1\r# y\n')!)).toBe('- x = 1\n+ x = 1<U+000D># y\n  ');
    expect(lineDiff('a\n', 'a')).toMatch(/^[+-] /m);
    for (const [before, after] of [['a\r\n', 'a\n'], ['a', 'a\n'], [`${String.fromCodePoint(0xfeff)}a`, 'a'], ['é', 'é']]) {
      expect(lineDiff(before, after)).toMatch(/^[+-] /m);
    }
  });
});
