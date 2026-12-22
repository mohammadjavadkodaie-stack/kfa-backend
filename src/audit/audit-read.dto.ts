import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { isUuid } from '../common/middleware/request-id.middleware';

/** Largest page the trail serves; the panel asks for 50 and pages from there. */
export const AUDIT_READ_MAX_LIMIT = 100;
export const AUDIT_READ_DEFAULT_LIMIT = 50;

/**
 * A cursor is opaque to the client and validated here: two parts, a real date and
 * a uuid. Anything else is refused before it reaches the query, so the parameter
 * can never turn into an assertion about the data.
 */
const cursorSchema = z
  .string()
  .max(120)
  .transform((value, ctx) => {
    let parsed: unknown;

    try {
      parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    } catch {
      ctx.addIssue({ code: 'custom', message: 'invalid cursor' });
      return z.NEVER;
    }

    if (typeof parsed !== 'object' || parsed === null) {
      ctx.addIssue({ code: 'custom', message: 'invalid cursor' });
      return z.NEVER;
    }

    const { createdAt, id } = parsed as { createdAt?: unknown; id?: unknown };
    const date = typeof createdAt === 'string' ? new Date(createdAt) : null;

    if (date === null || Number.isNaN(date.getTime()) || typeof id !== 'string' || !isUuid(id)) {
      ctx.addIssue({ code: 'custom', message: 'invalid cursor' });
      return z.NEVER;
    }

    return { createdAt: date, id };
  });

/** Action names are the dotted tokens the services write; nothing else is a filter. */
const actionSchema = z
  .string()
  .min(3)
  .max(120)
  .regex(/^[a-z0-9]+(?:[._-][a-z0-9]+)*$/, 'invalid action');

const querySchema = z
  .object({
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(AUDIT_READ_MAX_LIMIT)
      .default(AUDIT_READ_DEFAULT_LIMIT),
    cursor: cursorSchema.optional(),
    action: actionSchema.optional(),
  })
  .strict();

export interface AuditReadQuery {
  readonly limit: number;
  readonly cursor?: { readonly createdAt: Date; readonly id: string };
  readonly action?: string;
}

/**
 * Parses the query string, or answers the same generic 400 for every malformed
 * shape: a refusal never says which part the caller got wrong.
 */
export function parseAuditReadQuery(raw: unknown): AuditReadQuery {
  const result = querySchema.safeParse(raw ?? {});

  if (!result.success) throw new BadRequestException();

  return {
    limit: result.data.limit,
    ...(result.data.cursor === undefined ? {} : { cursor: result.data.cursor }),
    ...(result.data.action === undefined ? {} : { action: result.data.action }),
  };
}

/** The cursor a caller sends back: opaque, built from the last row of the page. */
export function encodeAuditCursor(createdAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ createdAt: createdAt.toISOString(), id }), 'utf8').toString(
    'base64url',
  );
}
