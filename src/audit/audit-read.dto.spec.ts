import { BadRequestException } from '@nestjs/common';
import { encodeAuditCursor, parseAuditReadQuery } from './audit-read.dto';

const ID = '11111111-1111-4111-8111-111111111111';
const AT = new Date('2026-12-04T10:00:00.000Z');

function refusal(raw: unknown): BadRequestException {
  try {
    parseAuditReadQuery(raw);
  } catch (error) {
    if (error instanceof BadRequestException) return error;

    throw error;
  }

  throw new Error('the query was expected to be refused');
}

describe('parseAuditReadQuery', () => {
  it('defaults to one 50-row page', () => {
    expect(parseAuditReadQuery({})).toEqual({ limit: 50 });
    expect(parseAuditReadQuery(undefined)).toEqual({ limit: 50 });
  });

  it('accepts a limit, an action and a cursor', () => {
    expect(
      parseAuditReadQuery({
        limit: '25',
        action: 'admin.admin.grant',
        cursor: encodeAuditCursor(AT, ID),
      }),
    ).toEqual({
      limit: 25,
      action: 'admin.admin.grant',
      cursor: { createdAt: AT, id: ID },
    });
  });

  it('refuses an unknown key instead of ignoring it', () => {
    expect(refusal({ limit: '10', page: '2' }).getStatus()).toBe(400);
  });

  it('refuses a limit outside the window', () => {
    expect(refusal({ limit: '0' }).getStatus()).toBe(400);
    expect(refusal({ limit: '101' }).getStatus()).toBe(400);
    expect(refusal({ limit: 'many' }).getStatus()).toBe(400);
  });

  it('refuses an action that is not a dotted token', () => {
    expect(refusal({ action: 'Admin Grant' }).getStatus()).toBe(400);
    expect(refusal({ action: 'a' }).getStatus()).toBe(400);
  });

  it('refuses a cursor that was not produced here', () => {
    expect(refusal({ cursor: 'not-a-cursor' }).getStatus()).toBe(400);
    expect(refusal({ cursor: Buffer.from('{"id":"x"}').toString('base64url') }).getStatus()).toBe(
      400,
    );
    expect(
      refusal({
        cursor: Buffer.from(`{"createdAt":"${AT.toISOString()}","id":"not-a-uuid"}`).toString(
          'base64url',
        ),
      }).getStatus(),
    ).toBe(400);
  });
});
