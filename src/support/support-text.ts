import { BadRequestException } from '@nestjs/common';

/**
 * One place that decides what a subject and a message body may be.
 *
 * A support message is plain text: no markup, no control characters, no NUL and
 * no zero-width smuggled payloads. The API normalises and caps the value here,
 * the table repeats the length rule as a CHECK, and the page renders the text as
 * text - three independent answers to "this is not HTML".
 */

/** Longest subject: one readable line above a conversation. */
export const SUPPORT_SUBJECT_MAX = 120;

/** Shortest subject: a single character is not something staff can triage. */
export const SUPPORT_SUBJECT_MIN = 3;

/** Longest message: a full-screen report, not a document. */
export const SUPPORT_BODY_MAX = 4000;

/**
 * C0 controls except tab (0x09) and newline (0x0a), plus DEL. A carriage return
 * is normalised to a newline before this runs, so a CRLF client is not refused.
 */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;

/**
 * Trims, normalises line endings and refuses anything outside the contract.
 * Every refusal is the same generic 400: a caller learns what is wrong with its
 * own input and nothing else.
 */
export function normalizeSupportText(value: unknown, max: number): string {
  if (typeof value !== 'string') throw new BadRequestException();

  const normalized = value.replace(/\r\n?/gu, '\n').trim();

  if (normalized.length === 0 || normalized.length > max) throw new BadRequestException();

  if (CONTROL_CHARACTERS.test(normalized)) throw new BadRequestException();

  return normalized;
}

/** The subject of a new thread: one line, no newline, at least three characters. */
export function parseSupportSubject(value: unknown): string {
  const subject = normalizeSupportText(value, SUPPORT_SUBJECT_MAX);

  if (subject.length < SUPPORT_SUBJECT_MIN || subject.includes('\n')) {
    throw new BadRequestException();
  }

  return subject;
}

/** The body of any message, from either side of the conversation. */
export function parseSupportBody(value: unknown): string {
  return normalizeSupportText(value, SUPPORT_BODY_MAX);
}

/** A body must be an object with exactly the fields the route names. */
function fields(value: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new BadRequestException();
  }

  const record = value as Record<string, unknown>;

  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) throw new BadRequestException();
  }

  return record;
}

/** `POST /support/threads`: a subject and the first message, nothing else. */
export function parseOpenThreadBody(value: unknown): { subject: string; body: string } {
  const record = fields(value, ['subject', 'body']);

  return {
    subject: parseSupportSubject(record.subject),
    body: parseSupportBody(record.body),
  };
}

/** Every reply, from either side: exactly one `body` field. */
export function parseMessageBody(value: unknown): string {
  return parseSupportBody(fields(value, ['body']).body);
}
