import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import {
  CARD_FONT_BOLD_PATH,
  CARD_FONT_REGULAR_PATH,
  CARD_LOGO_PATH,
  readCardAsset,
} from './card-assets';
import { toVisual } from './persian-text';

/**
 * The printable membership card.
 *
 * One page, exactly the size of the card (85.6 x 54 mm, the ISO/IEC 7810 ID-1
 * shape every plastic card and every card printer uses), with no margins, so
 * "print at 100%" gives the real thing instead of a page with a card somewhere
 * on it.
 *
 * Everything the card claims is printed: who holds it, the national-id number in
 * full, the serial, the competition period it is valid for and a QR code that
 * opens the verification page. The QR carries the public code and nothing else -
 * no name, no id - so a photograph of the card leaks one code, and that code can
 * be revoked by the panel.
 *
 * The PDF is built in memory: nothing is written to disk and nothing is cached,
 * which is why the same card can be downloaded as often as its holder asks.
 */

/** Millimetres to PDF points (72 per inch / 25.4 mm per inch). */
const mm = (value: number): number => (value * 72) / 25.4;

/** The card is 85.6 x 54 mm; these are the two page dimensions in points. */
export const CARD_WIDTH_POINTS = mm(85.6);
export const CARD_HEIGHT_POINTS = mm(54);

/** Brand red, taken from the site's `--primary` token. */
const BRAND_RED = '#b00e24';
const INK = '#111827';
const MUTED = '#6b7280';
const HAIRLINE = '#d4d4d8';
const PAPER = '#ffffff';

/** The photo the card embeds, exactly as the photo pipeline stored it. */
export interface CardPhoto {
  readonly bytes: Buffer;
  readonly contentType: 'image/jpeg' | 'image/png';
}

export interface CardPdfInput {
  /** First and last name as stored; shaped here, never by the caller. */
  readonly holderName: string;
  /** Digits only, printed in full - that is what the card is for. */
  readonly nationalId: string;
  readonly serial: string;
  /** The public verification code, also encoded in the QR. */
  readonly code: string;
  readonly periodTitle: string;
  /** ISO dates (`YYYY-MM-DD`); the web page localises them, the card does not. */
  readonly startsOn: string;
  readonly endsOn: string;
  readonly issuedOn: string;
  /** Absolute address the QR opens. */
  readonly verifyUrl: string;
  readonly clubName?: string | null;
  readonly photo?: CardPhoto | null;
}

/** One printed field: a bilingual label above its value. */
interface Field {
  readonly label: string;
  readonly value: string;
  readonly size?: number;
}

/**
 * Builds the PDF and resolves with its bytes.
 *
 * The document is small (one page, one image and one QR), so it is assembled in
 * memory and handed to the controller as a single buffer.
 */
export async function buildCardPdf(input: CardPdfInput): Promise<Buffer> {
  const qrPng = await QRCode.toBuffer(input.verifyUrl, {
    type: 'png',
    // Quiet zone included so a phone camera reads it against the card edge.
    margin: 0,
    width: 512,
    errorCorrectionLevel: 'M',
  });

  const logo = readCardAsset(CARD_LOGO_PATH);

  const document = new PDFDocument({
    size: [CARD_WIDTH_POINTS, CARD_HEIGHT_POINTS],
    margin: 0,
    // The card is a card, not a document: no compression problems, no metadata
    // beyond the title, and no PDF outline.
    info: { Title: `KFA membership card ${input.serial}`, Creator: 'KFA' },
    autoFirstPage: true,
  });

  document.registerFont('card', CARD_FONT_REGULAR_PATH);
  document.registerFont('card-bold', CARD_FONT_BOLD_PATH);

  const chunks: Buffer[] = [];
  const finished = new Promise<Buffer>((resolve, reject) => {
    document.on('data', (chunk: Buffer) => chunks.push(chunk));
    document.on('end', () => resolve(Buffer.concat(chunks)));
    document.on('error', reject);
  });

  drawCard(document, input, { logo, qrPng });
  document.end();

  return finished;
}

/** Everything on the page, in points. Split out so the layout is one screen. */
function drawCard(
  document: PDFKit.PDFDocument,
  input: CardPdfInput,
  assets: { readonly logo: Buffer; readonly qrPng: Buffer },
): void {
  const width = CARD_WIDTH_POINTS;
  const height = CARD_HEIGHT_POINTS;

  document.rect(0, 0, width, height).fill(PAPER);

  // The red band: the mark on the reading-start side of the header (which is the
  // right edge on an RTL card), the Persian title under it.
  const bandHeight = mm(11.5);
  document.rect(0, 0, width, bandHeight).fill(BRAND_RED);

  const bandInset = mm(3.2);
  document.image(assets.logo, bandInset, mm(2.4), { height: mm(6.4) });

  document
    .font('card-bold')
    .fontSize(7.4)
    .fillColor(PAPER)
    .text(toVisual('کارت عضویت ورزشی'), width - mm(3.2) - mm(50), mm(2.6), {
      width: mm(50),
      align: 'right',
      lineBreak: false,
      height: mm(5),
    });

  document
    .font('card')
    .fontSize(3.9)
    .fillColor(PAPER)
    .text('ATHLETE MEMBERSHIP CARD', width - mm(3.2) - mm(50), mm(7.1), {
      width: mm(50),
      align: 'right',
      lineBreak: false,
      height: mm(3),
      characterSpacing: 0.35,
    });

  // The photo sits on the reading-start side, so an eye finds the face first.
  const photo = { x: width - mm(3.2) - mm(23), y: mm(14.4), w: mm(23), h: mm(27.4) };
  drawPhoto(document, photo, input.photo ?? null);

  // The text column stops short of the photo.
  const columnRight = photo.x - mm(2.6);
  const columnLeft = mm(3.4);
  const columnWidth = columnRight - columnLeft;

  document
    .font('card-bold')
    .fontSize(10.2)
    .fillColor(INK)
    .text(toVisual(input.holderName), columnLeft, mm(14.6), {
      width: columnWidth,
      align: 'right',
      lineBreak: false,
      height: mm(5.6),
      ellipsis: true,
    });

  const fields: Field[] = [
    { label: 'شماره ملی · National ID', value: input.nationalId, size: 7.2 },
    { label: 'شماره عضویت · Serial', value: input.serial, size: 6.6 },
    {
      label: 'اعتبار · Valid',
      value: `${input.startsOn} - ${input.endsOn}`,
      size: 6.2,
    },
  ];

  let cursor = mm(21.4);
  for (const field of fields) {
    cursor = drawField(document, field, { left: columnLeft, width: columnWidth, top: cursor });
  }

  // The competition itself, then the issue date, in the quiet corner below the
  // fields; the QR takes the bottom edge on the reading-start side.
  document
    .font('card-bold')
    .fontSize(5.4)
    .fillColor(INK)
    .text(toVisual(input.periodTitle), columnLeft, mm(38.4), {
      width: columnWidth,
      align: 'right',
      lineBreak: false,
      height: mm(4),
      ellipsis: true,
    });

  const footnote =
    input.clubName == null || input.clubName === ''
      ? `صادر شده در ${input.issuedOn}`
      : `${input.clubName} · ${input.issuedOn}`;

  document
    .font('card')
    .fontSize(3.9)
    .fillColor(MUTED)
    .text(toVisual(footnote), columnLeft, mm(41.4), {
      width: columnWidth,
      align: 'right',
      lineBreak: false,
      height: mm(3),
      ellipsis: true,
    });

  const qrSize = mm(9);
  const qrX = width - mm(3.4) - qrSize;
  const qrY = height - mm(3.4) - qrSize;
  document.image(assets.qrPng, qrX, qrY, { width: qrSize, height: qrSize });

  document
    .font('card')
    .fontSize(3.6)
    .fillColor(MUTED)
    .text(toVisual('اسکن کنید'), columnLeft, height - mm(6.5), {
      width: qrX - columnLeft - mm(1.5),
      align: 'right',
      lineBreak: false,
      height: mm(3),
    })
    .text(input.code, columnLeft, height - mm(4.2), {
      width: qrX - columnLeft - mm(1.5),
      align: 'right',
      lineBreak: false,
      height: mm(3),
      characterSpacing: 0.4,
    });

  // A hairline keeps the card readable when it is printed on white paper.
  document
    .lineWidth(0.6)
    .strokeColor(HAIRLINE)
    .rect(0.3, 0.3, width - 0.6, height - 0.6)
    .stroke();
}

/** Draws one label/value pair and reports the next free y position. */
function drawField(
  document: PDFKit.PDFDocument,
  field: Field,
  box: { readonly left: number; readonly width: number; readonly top: number },
): number {
  document
    .font('card')
    .fontSize(3.9)
    .fillColor(MUTED)
    .text(toVisual(field.label), box.left, box.top, {
      width: box.width,
      align: 'right',
      lineBreak: false,
      height: mm(2.6),
      ellipsis: true,
    });

  document
    .font('card-bold')
    .fontSize(field.size ?? 6.4)
    .fillColor(INK)
    .text(field.value, box.left, box.top + mm(2.5), {
      width: box.width,
      align: 'right',
      lineBreak: false,
      height: mm(3.6),
      ellipsis: true,
    });

  return box.top + mm(6.1);
}

/**
 * The portrait, cropped to the frame. `cover` keeps the aspect ratio and cuts
 * the overflow, so a wide photo is not squashed into a tall box.
 */
function drawPhoto(
  document: PDFKit.PDFDocument,
  box: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
  photo: CardPhoto | null,
): void {
  if (photo === null) {
    document
      .roundedRect(box.x, box.y, box.w, box.h, mm(1.6))
      .lineWidth(0.7)
      .strokeColor(HAIRLINE)
      .stroke();
    document
      .font('card')
      .fontSize(4.2)
      .fillColor(MUTED)
      .text(toVisual('بدون عکس'), box.x, box.y + box.h / 2 - mm(1), {
        width: box.w,
        align: 'center',
        lineBreak: false,
        height: mm(3),
      });
    return;
  }

  // The clip keeps the rounded corners: PDFKit has no rounded image mask.
  document.save();
  document.roundedRect(box.x, box.y, box.w, box.h, mm(1.6)).clip();
  document.image(photo.bytes, box.x, box.y, {
    cover: [box.w, box.h],
    align: 'center',
    valign: 'center',
  });
  document.restore();

  // The frame is drawn again on top: a clipped photot needs an edge of its own
  // when the card is printed on a white sheet.
  document
    .roundedRect(box.x, box.y, box.w, box.h, mm(1.6))
    .lineWidth(0.7)
    .strokeColor(HAIRLINE)
    .stroke();
}
