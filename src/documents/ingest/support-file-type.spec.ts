import {
  SUPPORT_FILE_TYPES,
  SUPPORT_UPLOAD_MEDIA_TYPES,
  detectSupportFileKind,
  extensionOf,
} from './support-file-type';

const bytes = (...parts: (string | number[])[]): Buffer =>
  Buffer.concat(
    parts.map((part) =>
      typeof part === 'string' ? Buffer.from(part, 'latin1') : Buffer.from(part),
    ),
  );

const JPEG = bytes([0xff, 0xd8, 0xff, 0xe0], 'test-only');
const PNG = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'test-only');
const PDF = bytes('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n');
const ZIP = bytes([0x50, 0x4b, 0x03, 0x04], 'test-only');
const TEXT = bytes('Final round: 112.5 kg\nJudge 3: good lift\n');

describe('what a support attachment may be', () => {
  it('accepts the five kinds the table knows', () => {
    expect(detectSupportFileKind(JPEG)).toBe('jpeg');
    expect(detectSupportFileKind(PNG)).toBe('png');
    expect(detectSupportFileKind(PDF)).toBe('pdf');
    expect(detectSupportFileKind(ZIP)).toBe('zip');
    expect(detectSupportFileKind(TEXT)).toBe('text');
  });

  it('reads the type from the bytes, never from a name', () => {
    // The same bytes under any claim answer the same way: there is no name here.
    expect(detectSupportFileKind(PDF)).toBe('pdf');
    expect(detectSupportFileKind(bytes([0x50, 0x4b, 0x05, 0x06], 'empty archive'))).toBe('zip');
  });

  it('refuses a program, whatever it is called', () => {
    expect(detectSupportFileKind(bytes('MZ', 'test-only'))).toBeNull();
    expect(detectSupportFileKind(bytes([0x7f, 0x45, 0x4c, 0x46], 'test-only'))).toBeNull();
    expect(detectSupportFileKind(bytes([0xfe, 0xed, 0xfa, 0xce], 'test-only'))).toBeNull();
    expect(detectSupportFileKind(bytes([0xca, 0xfe, 0xba, 0xbe], 'test-only'))).toBeNull();
  });

  it('refuses a script, a page and a drawing', () => {
    expect(detectSupportFileKind(bytes('#!/bin/sh\nrm -rf /\n'))).toBeNull();
    expect(detectSupportFileKind(bytes('<!doctype html><html><body>x</body></html>'))).toBeNull();
    expect(detectSupportFileKind(bytes('<html><script>alert(1)</script></html>'))).toBeNull();
    expect(
      detectSupportFileKind(bytes('<svg xmlns="http://www.w3.org/2000/svg"><text>x</text></svg>')),
    ).toBeNull();
    expect(detectSupportFileKind(bytes('<?xml version="1.0"?><svg/>'))).toBeNull();
    expect(detectSupportFileKind(bytes('<script>alert(1)</script>'))).toBeNull();
  });

  it('refuses binary noise and an empty file', () => {
    expect(detectSupportFileKind(Buffer.alloc(0))).toBeNull();
    expect(detectSupportFileKind(Buffer.from([0x00, 0x01, 0x02, 0x03, 0x00]))).toBeNull();
    expect(detectSupportFileKind(Buffer.from([0xde, 0xad, 0xbe, 0xef]))).toBeNull();
  });

  it('keeps a comparison in a log as plain text', () => {
    expect(detectSupportFileKind(bytes('attempt 1 < 2 attempts\n'))).toBe('text');
    expect(detectSupportFileKind(bytes('  \n\tcode\tvalue\n'))).toBe('text');
  });

  it('refuses text longer than the text window', () => {
    const long = Buffer.alloc(1024 * 1024 + 1, 0x61);
    expect(detectSupportFileKind(long)).toBeNull();
  });
});

describe('stored type and download name', () => {
  it('maps every kind to one content type and one extension', () => {
    expect(SUPPORT_FILE_TYPES.jpeg).toEqual({ contentType: 'image/jpeg', extension: 'jpg' });
    expect(SUPPORT_FILE_TYPES.pdf.contentType).toBe('application/pdf');
    expect(extensionOf('application/pdf')).toBe('pdf');
    expect(extensionOf('text/plain')).toBe('txt');
    expect(extensionOf('application/zip')).toBe('zip');
    expect(extensionOf('application/x-unknown')).toBe('bin');
  });

  it('buffers the Office and text types a phone actually sends', () => {
    for (const type of [
      'application/pdf',
      'application/zip',
      'text/plain',
      'text/csv',
      'application/octet-stream',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ]) {
      expect(SUPPORT_UPLOAD_MEDIA_TYPES).toContain(type);
    }
  });
});
