/**
 * Turning stored Persian text into what the card PDF has to draw.
 *
 * PDFKit draws a string left to right, one glyph per code point: it does no
 * contextual shaping and no bidirectional reordering. Two steps are therefore
 * needed, and both are done here so the PDF builder stays about layout:
 *
 *   1. **Shaping** - every Arabic-script letter is replaced by its contextual
 *      presentation form (isolated, final, initial or medial), using the Arabic
 *      Presentation Forms-B block that Vazirmatn ships. Lam followed by an alef
 *      becomes the single ligature glyph the two letters share.
 *   2. **Reordering** - the shaped run is drawn right to left. That is done by
 *      reversing the order of its clusters, never by reversing a string: a
 *      combining mark stays behind its base letter.
 *
 * A string may mix scripts (`لیگ ۱۴۰۴`, `KFA-26-001001`), so it is first cut into
 * segments of "right-to-left text" and "everything else". Only the segments are
 * reordered: a latin or numeric segment keeps its own order, which is exactly
 * what a reader expects on both a Persian and an English card.
 *
 * This is not a full Unicode bidi implementation and does not try to be one. It
 * covers the strings the card prints: a person's name, a competition title, a
 * country, a city and a club name, plus the latin serial, id and dates.
 */

/** The four contextual forms, in the order the tables below use them. */
const ISOLATED = 0;
const FINAL = 1;
const INITIAL = 2;
const MEDIAL = 3;

/**
 * Presentation forms per letter: `[isolated]`, `[isolated, final]` for letters
 * that only join to the letter before them, and all four for the dual-joining
 * ones.
 */
const LETTER_FORMS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  '\u0621': ['\uFE80'], // ء
  '\u0622': ['\uFE81', '\uFE82'], // آ
  '\u0623': ['\uFE83', '\uFE84'], // أ
  '\u0624': ['\uFE85', '\uFE86'], // ؤ
  '\u0625': ['\uFE87', '\uFE88'], // إ
  '\u0626': ['\uFE89', '\uFE8A', '\uFE8B', '\uFE8C'], // ئ
  '\u0627': ['\uFE8D', '\uFE8E'], // ا
  '\u0628': ['\uFE8F', '\uFE90', '\uFE91', '\uFE92'], // ب
  '\u0629': ['\uFE93', '\uFE94'], // ة
  '\u062A': ['\uFE95', '\uFE96', '\uFE97', '\uFE98'], // ت
  '\u062B': ['\uFE99', '\uFE9A', '\uFE9B', '\uFE9C'], // ث
  '\u062C': ['\uFE9D', '\uFE9E', '\uFE9F', '\uFEA0'], // ج
  '\u062D': ['\uFEA1', '\uFEA2', '\uFEA3', '\uFEA4'], // ح
  '\u062E': ['\uFEA5', '\uFEA6', '\uFEA7', '\uFEA8'], // خ
  '\u062F': ['\uFEA9', '\uFEAA'], // د
  '\u0630': ['\uFEAB', '\uFEAC'], // ذ
  '\u0631': ['\uFEAD', '\uFEAE'], // ر
  '\u0632': ['\uFEAF', '\uFEB0'], // ز
  '\u0633': ['\uFEB1', '\uFEB2', '\uFEB3', '\uFEB4'], // س
  '\u0634': ['\uFEB5', '\uFEB6', '\uFEB7', '\uFEB8'], // ش
  '\u0635': ['\uFEB9', '\uFEBA', '\uFEBB', '\uFEBC'], // ص
  '\u0636': ['\uFEBD', '\uFEBE', '\uFEBF', '\uFEC0'], // ض
  '\u0637': ['\uFEC1', '\uFEC2', '\uFEC3', '\uFEC4'], // ط
  '\u0638': ['\uFEC5', '\uFEC6', '\uFEC7', '\uFEC8'], // ظ
  '\u0639': ['\uFEC9', '\uFECA', '\uFECB', '\uFECC'], // ع
  '\u063A': ['\uFECD', '\uFECE', '\uFECF', '\uFED0'], // غ
  '\u0641': ['\uFED1', '\uFED2', '\uFED3', '\uFED4'], // ف
  '\u0642': ['\uFED5', '\uFED6', '\uFED7', '\uFED8'], // ق
  '\u0643': ['\uFED9', '\uFEDA', '\uFEDB', '\uFEDC'], // ك
  '\u0644': ['\uFEDD', '\uFEDE', '\uFEDF', '\uFEE0'], // ل
  '\u0645': ['\uFEE1', '\uFEE2', '\uFEE3', '\uFEE4'], // م
  '\u0646': ['\uFEE5', '\uFEE6', '\uFEE7', '\uFEE8'], // ن
  '\u0647': ['\uFEE9', '\uFEEA', '\uFEEB', '\uFEEC'], // ه
  '\u0648': ['\uFEED', '\uFEEE'], // و
  '\u0649': ['\uFEEF', '\uFEF0'], // ى
  '\u064A': ['\uFEF1', '\uFEF2', '\uFEF3', '\uFEF4'], // ي
  // Persian additions: pe, che, zhe, keheh, farsi yeh, heh with yeh above.
  '\u067E': ['\uFB56', '\uFB57', '\uFB58', '\uFB59'], // پ
  '\u0686': ['\uFB7A', '\uFB7B', '\uFB7C', '\uFB7D'], // چ
  '\u0698': ['\uFB8A', '\uFB8B'], // ژ
  '\u06A9': ['\uFB8E', '\uFB8F', '\uFB90', '\uFB91'], // ک
  '\u06AF': ['\uFB92', '\uFB93', '\uFB94', '\uFB95'], // گ
  '\u06CC': ['\uFBFC', '\uFBFD', '\uFBFE', '\uFBFF'], // ی
  '\u06C0': ['\uFBA4', '\uFBA5'], // ۀ
});

/** Lam-alef ligatures: `[isolated, final]` for each alef the pair can use. */
const LAM_ALEF: Readonly<Record<string, readonly string[]>> = Object.freeze({
  '\u0627': ['\uFEFB', '\uFEFC'], // لا
  '\u0622': ['\uFEF5', '\uFEF6'], // لآ
  '\u0623': ['\uFEF7', '\uFEF8'], // لأ
  '\u0625': ['\uFEF9', '\uFEFA'], // لإ
});

const LAM = '\u0644';

/**
 * Letters that join only to the letter before them, so nothing may attach after
 * them. Their presence on either side of a letter decides its form.
 */
const RIGHT_JOINING_ONLY = new Set([
  '\u0621',
  '\u0622',
  '\u0623',
  '\u0624',
  '\u0625',
  '\u0627',
  '\u0629',
  '\u062F',
  '\u0630',
  '\u0631',
  '\u0632',
  '\u0648',
  '\u0649',
  '\u0698',
]);

/** Zero-width non-joiner: it breaks a join and prints nothing. */
const ZWNJ = '\u200C';
/** Marks that belong to the letter before them and have no width of their own. */
const COMBINING = /^[\u064B-\u065F\u0670\u06D6-\u06ED]$/u;
/** Pull-directional and join-control characters the card never prints. */
const INVISIBLE = new Set([
  '\u200E',
  '\u200F',
  '\u202A',
  '\u202B',
  '\u202C',
  '\u202D',
  '\u202E',
  '\u2066',
  '\u2067',
  '\u2068',
  '\u2069',
  '\u061C',
]);

/** True for a letter that has presentation forms, i.e. joins within a word. */
export function isArabicLetter(char: string | undefined): boolean {
  return char !== undefined && LETTER_FORMS[char] !== undefined;
}

/**
 * True when the text contains at least one Arabic-script letter, which is what
 * a caller checks before it decides to shape and reorder a value at all.
 */
export function containsArabicScript(value: string): boolean {
  for (const char of value) if (isArabicLetter(char)) return true;
  return false;
}

/** One letter and the marks drawn on top of it; reordering keeps them together. */
interface Cluster {
  readonly letter: string;
  readonly marks: readonly string[];
}

/** Cuts a run into letter-plus-marks clusters, dropping invisible controls. */
function toClusters(run: string): Cluster[] {
  const clusters: Cluster[] = [];
  let marks: string[] = [];

  for (const char of run) {
    if (INVISIBLE.has(char)) continue;

    if (COMBINING.test(char)) {
      marks.push(char);
      continue;
    }

    if (clusters.length > 0 && marks.length > 0) {
      const previous = clusters[clusters.length - 1] as Cluster;
      clusters[clusters.length - 1] = { letter: previous.letter, marks };
      marks = [];
    }

    clusters.push({ letter: char, marks: [] });
  }

  if (clusters.length > 0 && marks.length > 0) {
    const previous = clusters[clusters.length - 1] as Cluster;
    clusters[clusters.length - 1] = { letter: previous.letter, marks };
  }

  return clusters;
}

/** The shaped presentation form of one letter, given its neighbours. */
function formOf(letter: string, joinsBefore: boolean, joinsAfter: boolean): string {
  const forms = LETTER_FORMS[letter];

  if (forms === undefined) return letter;

  if (joinsBefore && joinsAfter && forms[MEDIAL] !== undefined) return forms[MEDIAL] as string;
  if (joinsBefore && forms[FINAL] !== undefined) return forms[FINAL] as string;
  if (joinsAfter && forms[INITIAL] !== undefined) return forms[INITIAL] as string;

  return forms[ISOLATED] as string;
}

/**
 * Shapes one right-to-left run (letters, spaces and Persian digits): the result
 * still reads in logical order, so `toVisual` is what a page draws.
 */
export function shapePersian(run: string): string {
  const clusters = toClusters(run.split(ZWNJ).join('\u0000'));
  const letters = clusters.map((cluster) => cluster.letter);

  /**
   * Whether the letter at `index` connects to the letter after it. That is a
   * property of the letter alone (a right-joining letter never does), so the
   * whole run can be decided before any form is chosen; a letter connects to the
   * one before it exactly when *that* letter connected forward.
   */
  const connectsForward = (index: number): boolean => {
    const letter = letters[index];
    const next = letters[index + 1];

    return (
      letter !== undefined &&
      next !== undefined &&
      letter !== '\u0000' &&
      next !== '\u0000' &&
      isArabicLetter(letter) &&
      isArabicLetter(next) &&
      !RIGHT_JOINING_ONLY.has(letter)
    );
  };

  const shaped: string[] = [];

  for (let index = 0; index < clusters.length; index += 1) {
    const current = clusters[index] as Cluster;
    const next = clusters[index + 1];

    // A ZWNJ marker is a hard break: no join crosses it and it prints nothing.
    if (current.letter === '\u0000') continue;

    const joinsBefore = index > 0 && connectsForward(index - 1);

    if (current.letter === LAM && next !== undefined && LAM_ALEF[next.letter] !== undefined) {
      const ligature = LAM_ALEF[next.letter] as readonly string[];
      shaped.push((joinsBefore ? ligature[FINAL] : ligature[ISOLATED]) as string);
      // The alef is part of the ligature; its marks still belong to the pair.
      shaped.push(next.marks.join(''));
      index += 1;
      continue;
    }

    shaped.push(
      formOf(current.letter, joinsBefore, connectsForward(index)),
      current.marks.join(''),
    );
  }

  return shaped.join('');
}

/** True for a character a right-to-left run may contain. */
function isRtlChar(char: string): boolean {
  // Digits are deliberately not part of a right-to-left run: a number keeps its
  // own order and only its *place* moves (see `toVisual`).
  return isArabicLetter(char) || char === ZWNJ || COMBINING.test(char) || INVISIBLE.has(char);
}

/** One segment of a mixed word: a right-to-left run or a left-to-right one. */
function toSegments(value: string): { rtl: boolean; text: string }[] {
  const segments: { rtl: boolean; text: string }[] = [];

  for (const char of value) {
    if (INVISIBLE.has(char)) continue;

    const rtl = isRtlChar(char);
    const last = segments[segments.length - 1];

    if (last !== undefined && last.rtl === rtl) {
      segments[segments.length - 1] = { rtl, text: last.text + char };
      continue;
    }

    segments.push({ rtl, text: char });
  }

  return segments;
}

/** Reverses one shaped right-to-left run cluster by cluster. */
function reverseRun(run: string): string {
  return toClusters(run)
    .reverse()
    .map((cluster) => `${cluster.letter}${cluster.marks.join('')}`)
    .join('');
}

/**
 * One word in visual order. A word can still mix scripts (`KFA26`, `۱۴۰۴م`), so
 * its segments are reversed inside the word - never across a space, which is why
 * the words themselves are reordered one level up.
 */
function visualWord(word: string): string {
  return toSegments(word)
    .map((segment) => ({
      rtl: segment.rtl,
      text: segment.rtl ? reverseRun(shapePersian(segment.text)) : segment.text,
    }))
    .reverse()
    .map((segment) => segment.text)
    .join('');
}

/**
 * What the PDF actually draws for one stored value: shaped, and in visual order.
 *
 * The caller passes the stored string, not a pre-reversed one, and draws the
 * result with a left-to-right text call. A value with no Arabic letter at all
 * (`KFA-26-001001`, `2026-03-01`) comes back unchanged.
 *
 * Words are reordered, not merged: a right-to-left sentence puts its first word
 * on the right, so the first word drawn has to be the last one of the sentence.
 * A run of left-to-right words stays in its own order (`National ID` is never
 * printed `ID National`) and only the runs swap places. Runs of spaces collapse
 * to one, which is all a printed line ever needs.
 */
export function toVisual(value: string): string {
  if (!containsArabicScript(value)) return value;

  const words = value.split(/\s+/u).filter((word) => word !== '');
  const runs: { rtl: boolean; words: string[] }[] = [];

  for (const word of words) {
    const rtl = wordDirection(word) === 'rtl';
    const last = runs[runs.length - 1];

    if (last !== undefined && last.rtl === rtl) last.words.push(word);
    else runs.push({ rtl, words: [word] });
  }

  return (
    runs
      .reverse()
      // Inside a right-to-left run the words trade places; a latin run keeps its.
      .flatMap((run) => (run.rtl ? run.words.map(visualWord).reverse() : run.words.map(visualWord)))
      .join(' ')
  );
}

/**
 * Which direction one word belongs to. Punctuation with no letter at all (`·`,
 * `/`, `-`) follows the paragraph, which on this card is right to left.
 */
function wordDirection(word: string): 'rtl' | 'ltr' {
  let latin = false;

  for (const char of word) {
    if (isArabicLetter(char)) return 'rtl';
    if (/^[0-9A-Za-z]$/u.test(char) || /^[\u0660-\u0669\u06F0-\u06F9]$/u.test(char)) latin = true;
  }

  return latin ? 'ltr' : 'rtl';
}
