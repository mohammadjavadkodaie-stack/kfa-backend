import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

import {
  MAX_CHAMPION_HEADLINE_LENGTH,
  MAX_CHAMPION_SEARCH_LENGTH,
  MIN_CHAMPION_SEARCH_LENGTH,
} from './season-champion.constants';

/**
 * The wire gates of the season-champion card.
 *
 * The headline is one line of text a person typed, so it is validated with a
 * strict object - an unknown key is a 400 - and then flattened: no control
 * characters, no runs of whitespace, no leading or trailing space. It is stored
 * as plain text and rendered as text by the page, so it is not escaped here.
 *
 * The picker's search is plain text too. An empty value means "no filter" (the
 * opening page), one letter is refused because it matches everybody, and a long
 * value is cut off by the column-independent cap.
 */

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/gu;
const WHITESPACE_RUN = /\s+/gu;

/** One line of plain text: control characters out, whitespace flattened, trimmed. */
export function cleanChampionText(value: string): string {
  return value.replace(CONTROL_CHARACTERS, ' ').replace(WHITESPACE_RUN, ' ').trim();
}

const saveFields = {
  athleteProfileId: z.uuid(),
  headline: z.string().max(MAX_CHAMPION_HEADLINE_LENGTH),
  enabled: z.boolean(),
} as const;

/** `PUT /admin/season-champion`: every field is declared, none may be missing. */
export const championSaveSchema = z.strictObject(saveFields);

/** What the service receives once the gate has normalised the title. */
export interface ChampionSaveInput {
  readonly athleteProfileId: string;
  readonly headline: string;
  readonly enabled: boolean;
}

/** Parses one save; a blank or overlong title is the generic 400. */
export function parseChampionSave(body: unknown): ChampionSaveInput {
  const parsed = championSaveSchema.safeParse(body ?? {});

  if (!parsed.success) throw new BadRequestException();

  const headline = cleanChampionText(parsed.data.headline);

  if (headline.length === 0 || headline.length > MAX_CHAMPION_HEADLINE_LENGTH) {
    throw new BadRequestException();
  }

  return {
    athleteProfileId: parsed.data.athleteProfileId,
    headline,
    enabled: parsed.data.enabled,
  };
}

/** `GET /admin/season-champion/athletes?query=`: one optional text field. */
export const championSearchQuerySchema = z.strictObject({
  query: z.string().max(MAX_CHAMPION_SEARCH_LENGTH).optional(),
});

/** The search text, cleaned; `null` means "the opening page". */
export function parseChampionSearchQuery(query: unknown): string | null {
  const parsed = championSearchQuerySchema.safeParse(query ?? {});

  if (!parsed.success) throw new BadRequestException();

  const text = cleanChampionText(parsed.data.query ?? '');

  if (text === '') return null;
  if (text.length < MIN_CHAMPION_SEARCH_LENGTH) throw new BadRequestException();

  return text;
}
