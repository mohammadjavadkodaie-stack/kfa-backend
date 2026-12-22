import { BadRequestException } from '@nestjs/common';
import {
  parseMessageBody,
  parseOpenThreadBody,
  parseSupportBody,
  parseSupportSubject,
  SUPPORT_BODY_MAX,
} from './support-text';

describe('support text', () => {
  it('trims, normalises CRLF and keeps the text as plain text', () => {
    expect(parseSupportBody('  first line\r\nsecond <b>line</b>  ')).toBe(
      'first line\nsecond <b>line</b>',
    );
  });

  it('accepts exactly the cap and refuses one character more', () => {
    const atCap = 'a'.repeat(SUPPORT_BODY_MAX);

    expect(parseSupportBody(atCap)).toBe(atCap);
    expect(() => parseSupportBody(`${atCap}a`)).toThrow(BadRequestException);
  });

  it('refuses empty text, a non-string and a control character', () => {
    for (const value of ['', '   ', 42, null, undefined, 'bell\u0007here']) {
      expect(() => parseSupportBody(value)).toThrow(BadRequestException);
    }
  });

  it('keeps a tab and a newline, which a real report may contain', () => {
    expect(parseSupportBody('a\tb\nc')).toBe('a\tb\nc');
  });

  it('refuses a subject shorter than three characters or split over two lines', () => {
    expect(() => parseSupportSubject('ab')).toThrow(BadRequestException);
    expect(() => parseSupportSubject('line one\nline two')).toThrow(BadRequestException);
    expect(parseSupportSubject('  hey  ')).toBe('hey');
  });

  it('reads exactly the two fields of a new thread', () => {
    expect(parseOpenThreadBody({ subject: 'Payments', body: 'Hello' })).toEqual({
      subject: 'Payments',
      body: 'Hello',
    });
    expect(() => parseOpenThreadBody({ subject: 'Payments', body: 'Hello', id: 'x' })).toThrow(
      BadRequestException,
    );
    expect(() => parseOpenThreadBody(['Payments'])).toThrow(BadRequestException);
  });

  it('reads exactly the one field of a reply', () => {
    expect(parseMessageBody({ body: 'Thanks' })).toBe('Thanks');
    expect(() => parseMessageBody({ body: 'Thanks', author: 'staff' })).toThrow(
      BadRequestException,
    );
  });
});
