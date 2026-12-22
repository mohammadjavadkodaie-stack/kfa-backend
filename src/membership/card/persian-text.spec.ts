import { containsArabicScript, shapePersian, toVisual } from './persian-text';

/**
 * The expected values were produced by `arabic_reshaper` + `python-bidi`, the
 * reference implementation of the same two steps, and by a browser's own
 * shaping: the card has to look the way every other Persian page looks.
 */

/** Code points of a string, so a failure shows the glyphs and not a wall of text. */
function codes(value: string): string {
  return Array.from(value, (char) => char.codePointAt(0)?.toString(16)).join(' ');
}

describe('persian card text', () => {
  it('joins a word into its contextual forms', () => {
    // س initial, the لا ligature, م isolated (an alef never joins forward).
    expect(codes(shapePersian('سلام'))).toBe('feb3 fefc fee1');
  });

  it('breaks the join where a letter cannot reach the next one', () => {
    // ب initial, ا final, ش initial, گ medial, ا final, ه isolated: the join
    // between ا and ش is broken, the one between ش and گ is not.
    expect(codes(shapePersian('باشگاه'))).toBe('fe91 fe8e feb7 fb95 fe8e fee9');
  });

  it('turns lam followed by an alef into the single ligature glyph', () => {
    // لا ligature, then ل initial and ه final: the ل after the ligature joins forward.
    expect(codes(shapePersian('لاله'))).toBe('fefb fedf feea');
  });

  it('breaks a join on a zero-width non-joiner and prints nothing for it', () => {
    const shaped = shapePersian('محمدی\u200Cزاده');

    expect(shaped).not.toContain('\u200C');
    // د never joins forward, so the ی before the ZWNJ is isolated.
    expect(codes(shaped)).toBe('fee3 fea4 fee4 feaa fbfc feaf fe8d fea9 fee9');
  });

  it('leaves a latin value exactly as it came', () => {
    for (const value of ['KFA-26-001001', '2026-03-01', 'Ali Mohammadi']) {
      expect(toVisual(value)).toBe(value);
      expect(containsArabicScript(value)).toBe(false);
    }
  });

  it('puts the first word of a Persian sentence on the right', () => {
    // Drawn left to right, the *last* word comes first.
    expect(toVisual('شماره ملی')).toBe('ﯽﻠﻣ ﻩﺭﺎﻤﺷ');
    expect(toVisual('علی محمدی')).toBe('ﯼﺪﻤﺤﻣ ﯽﻠﻋ');
  });

  it('keeps a latin run in its own order inside a Persian line', () => {
    expect(toVisual('شماره ملی · National ID')).toBe('National ID · ﯽﻠﻣ ﻩﺭﺎﻤﺷ');
  });

  it('keeps a date in one piece and moves the whole run', () => {
    expect(toVisual('صادر شده در 2026-02-20')).toBe('2026-02-20 ﺭﺩ ﻩﺪﺷ ﺭﺩﺎﺻ');
  });

  it('keeps Persian digits in their own order', () => {
    const visual = toVisual('دوره ۱۴۰۴');

    // The number is one left-to-right run, so it lands at the start of the
    // visual string - the left end of a right-to-left line - in its own order.
    expect(visual).toBe('۱۴۰۴ ﻩﺭﻭﺩ');
  });
});
