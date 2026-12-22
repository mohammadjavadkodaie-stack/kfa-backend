import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The files the card PDF is made of.
 *
 * `assets/` sits beside `src/` in the repository and beside `dist/` once the
 * image is built, and this module is two directories below either of them, so
 * one relative path resolves in both places (and in the tests, which run from
 * `src`). The Dockerfile copies the directory into the runtime image.
 */
export const ASSETS_DIRECTORY = join(__dirname, '..', '..', '..', 'assets');

/** Vazirmatn (FD variant, subset), for every string the card prints. */
export const CARD_FONT_REGULAR_PATH = join(ASSETS_DIRECTORY, 'fonts', 'Vazirmatn-Regular.ttf');
export const CARD_FONT_BOLD_PATH = join(ASSETS_DIRECTORY, 'fonts', 'Vazirmatn-Bold.ttf');

/** The KFA mark, drawn from the same file the site serves. */
export const CARD_LOGO_PATH = join(ASSETS_DIRECTORY, 'brand', 'logo-mark.png');

/**
 * Reads one asset. A missing file is a deployment fault, not user input: the
 * caller turns it into a generic 503 and the reason stays in the server log.
 */
export function readCardAsset(path: string): Buffer {
  return readFileSync(path);
}
