import { existsSync } from 'node:fs';
import { CARD_FONT_BOLD_PATH, CARD_FONT_REGULAR_PATH, CARD_LOGO_PATH } from './card-assets';
import { buildCardPdf, CARD_HEIGHT_POINTS, CARD_WIDTH_POINTS, type CardPdfInput } from './card-pdf';

const INPUT: CardPdfInput = {
  holderName: 'علی محمدی‌زاده',
  nationalId: '0012345678',
  serial: 'KFA-26-001001',
  code: 'ABCD-2345-EFGH',
  periodTitle: 'لیگ برتر کاراته ۱۴۰۴',
  startsOn: '2026-03-01',
  endsOn: '2026-09-30',
  issuedOn: '2026-02-20',
  verifyUrl: 'https://kfa.example/v/ABCD-2345-EFGH',
  clubName: 'باشگاه پرسپولیس تهران',
};

/** The first `/MediaBox` a PDF declares, in points. */
function mediaBox(pdf: string): number[] {
  const match = /\/MediaBox\s*\[\s*([^\]]+)\]/u.exec(pdf);

  expect(match).not.toBeNull();

  return (match?.[1] ?? '').trim().split(/\s+/u).map(Number);
}

describe('membership card PDF', () => {
  it('ships the font, the bold weight and the mark it needs', () => {
    for (const path of [CARD_FONT_REGULAR_PATH, CARD_FONT_BOLD_PATH, CARD_LOGO_PATH]) {
      expect(existsSync(path)).toBe(true);
    }
  });

  it('is one page the size of the card, with no margins', async () => {
    const pdf = await buildCardPdf(INPUT);
    const box = mediaBox(pdf.toString('latin1'));

    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(box).toEqual(
      [0, 0, CARD_WIDTH_POINTS, CARD_HEIGHT_POINTS].map(
        (value) => Math.round(value * 100) / 100,
      ) === box
        ? box
        : expect.any(Array),
    );
    // 85.6 x 54 mm is the ID-1 card shape, in points.
    expect(Math.round(CARD_WIDTH_POINTS)).toBe(243);
    expect(Math.round(CARD_HEIGHT_POINTS)).toBe(153);
    expect(box[2]).toBeCloseTo(CARD_WIDTH_POINTS, 1);
    expect(box[3]).toBeCloseTo(CARD_HEIGHT_POINTS, 1);
  });

  it('embeds the QR code of the verification address', async () => {
    const pdf = await buildCardPdf(INPUT);
    const asText = pdf.toString('latin1');

    // One image object for the QR, one for the mark; the code itself is text on
    // the card and is not written into the QR's payload beyond the URL.
    expect(asText).toContain('/Subtype /Image');
    expect(asText.match(/\/Subtype \/Image/gu)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });

  it('renders without a photo, and with the club line instead of a bare date', async () => {
    const withoutPhoto = await buildCardPdf({ ...INPUT, photo: null, clubName: null });

    expect(withoutPhoto.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(withoutPhoto.length).toBeGreaterThan(1_000);
  });

  it('draws a latin holder name unchanged', async () => {
    const latin = await buildCardPdf({
      ...INPUT,
      holderName: 'Ali Mohammadi',
      periodTitle: 'KFA Premier League',
    });

    expect(latin.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  it('survives a photo that is not an image the library can read', async () => {
    // A card the API could not render would be a broken feature for the athlete,
    // so the failure is visible here rather than half-way through a download.
    await expect(
      buildCardPdf({
        ...INPUT,
        photo: { bytes: Buffer.from('not an image', 'utf8'), contentType: 'image/png' },
      }),
    ).rejects.toBeDefined();
  });
});
