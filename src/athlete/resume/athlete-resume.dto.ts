import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

/** The path segment of the public resume; anything but a UUID is the generic 400. */
export function parseAthleteProfileId(value: string): string {
  const parsed = z.uuid().safeParse(value);

  if (!parsed.success) throw new BadRequestException();

  return parsed.data;
}

/** The vocabulary of the belt column; the page prints it as text. */
export const BELT_LENGTH = { min: 1, max: 30 } as const;
