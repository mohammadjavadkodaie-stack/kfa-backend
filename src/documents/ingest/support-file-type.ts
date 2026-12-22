/**
 * What may be attached to a support message, decided from the bytes.
 *
 * A support conversation carries screenshots, a receipt, a screenshot exported
 * as PDF, an Office file or a plain text log - and never a program. So the gate
 * is a short allowlist read from the magic bytes, with an explicit refusal list
 * in front of it: an executable, a script, a page or a drawing is refused by
 * what it *is*, not by what it is called. The declared file name never reaches
 * this function, and the detected kind is the type that gets stored, so a
 * renamed file cannot change how it is served later.
 */

export type SupportFileKind = 'jpeg' | 'png' | 'pdf' | 'zip' | 'text';

export interface SupportFileType {
  /** The type stored on the row and sent as `Content-Type` on the download. */
  readonly contentType: string;
  /** Extension used for the download's file name: the type decides it, never the uploader. */
  readonly extension: string;
}

export const SUPPORT_FILE_TYPES: Readonly<Record<SupportFileKind, SupportFileType>> = {
  jpeg: { contentType: 'image/jpeg', extension: 'jpg' },
  png: { contentType: 'image/png', extension: 'png' },
  pdf: { contentType: 'application/pdf', extension: 'pdf' },
  zip: { contentType: 'application/zip', extension: 'zip' },
  text: { contentType: 'text/plain', extension: 'txt' },
};

/** The declared types the raw parser is willing to buffer; the bytes decide. */
export const SUPPORT_UPLOAD_MEDIA_TYPES = [
  'image/jpeg',
  'image/png',
  'application/pdf',
  'application/zip',
  'application/x-zip-compressed',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.oasis.opendocument.text',
  'application/vnd.oasis.opendocument.spreadsheet',
  'text/plain',
  'text/csv',
  // Browsers and phones send this for a file they do not recognise; the magic
  // bytes below are the real gate, so buffering it is not a decision.
  'application/octet-stream',
] as const;

/** The extension and file name of one stored type; unknown types get `.bin`. */
export function extensionOf(contentType: string): string {
  const known = Object.values(SUPPORT_FILE_TYPES).find((type) => type.contentType === contentType);

  return known?.extension ?? 'bin';
}

/** Longer than this cannot be a text file we would keep. */
const MAX_TEXT_BYTES = 1024 * 1024;

/** Program containers, refused before anything else is looked at. */
const EXECUTABLE_PREFIXES: readonly Buffer[] = [
  Buffer.from('MZ', 'latin1'), // DOS/PE
  Buffer.from([0x7f, 0x45, 0x4c, 0x46]), // ELF
  Buffer.from([0xfe, 0xed, 0xfa, 0xce]), // Mach-O 32
  Buffer.from([0xce, 0xfa, 0xed, 0xfe]), // Mach-O 32 (reversed)
  Buffer.from([0xfe, 0xed, 0xfa, 0xcf]), // Mach-O 64
  Buffer.from([0xcf, 0xfa, 0xed, 0xfe]), // Mach-O 64 (reversed)
  Buffer.from([0xca, 0xfe, 0xba, 0xbe]), // Java class / universal binary
];

/** A tag, a declaration or a shebang: markup or a script, never plain text. */
const MARKUP_OR_SCRIPT = /<\s*[!?/]?\s*[a-zA-Z]|^#!/u;

function startsWith(bytes: Buffer, prefix: Buffer): boolean {
  return bytes.length >= prefix.length && bytes.subarray(0, prefix.length).equals(prefix);
}

/** UTF-8 text without a NUL byte and without markup; null for anything else. */
function detectText(bytes: Buffer): SupportFileKind | null {
  if (bytes.length === 0 || bytes.length > MAX_TEXT_BYTES) return null;
  if (bytes.includes(0)) return null;

  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }

  const trimmed = text.trimStart();
  if (trimmed === '') return null;
  // XML (so also SVG), HTML and scripts start with one of these.
  if (MARKUP_OR_SCRIPT.test(trimmed)) return null;

  return 'text';
}

/**
 * The kind of one attachment, or `null` when it is not allowed.
 *
 * The order matters: a refused container is refused even if its first bytes
 * happen to match nothing, and a known signature wins over the text check.
 */
export function detectSupportFileKind(bytes: Buffer): SupportFileKind | null {
  for (const prefix of EXECUTABLE_PREFIXES) {
    if (startsWith(bytes, prefix)) return null;
  }

  if (startsWith(bytes, Buffer.from([0xff, 0xd8, 0xff]))) return 'jpeg';
  if (startsWith(bytes, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return 'png';
  if (startsWith(bytes, Buffer.from('%PDF-', 'latin1'))) return 'pdf';
  if (startsWith(bytes, Buffer.from([0x50, 0x4b, 0x03, 0x04]))) return 'zip';
  if (startsWith(bytes, Buffer.from([0x50, 0x4b, 0x05, 0x06]))) return 'zip';

  return detectText(bytes);
}
