/**
 * The five sponsor companies the owner sent (stage 25), with every channel that
 * was found for them.
 *
 * The rows are real organisations, not demo content, so they live in their own
 * fixture and their own import script: clearing the demo seed never touches
 * them. `description` and the channel `label`s are data, printed as written in
 * every locale; the channel kind itself is translated by the site.
 *
 * Contact values follow the patterns in `company/company-contacts.ts` (a handle
 * for a social channel, an address for e-mail, an international number for a
 * phone), so the public page can turn each one into a working link safely.
 */
import type { CompanyContactKindValue } from '../company/company-contacts';

export interface SponsorContactSeed {
  readonly kind: CompanyContactKindValue;
  /** Optional line that says whose channel it is, printed before the value. */
  readonly label: string | null;
  readonly value: string;
}

export interface SponsorSeed {
  readonly slug: string;
  readonly displayName: string;
  /** ISO 3166-1 alpha-2 of the organisation's office. */
  readonly country: string;
  readonly description: string;
  readonly websiteUrl: string | null;
  readonly contacts: readonly SponsorContactSeed[];
}

/** The six placeholder partners the demo seed used to plant, now retired. */
export const DEMO_PARTNER_SLUGS = [
  'kfa-federation',
  'atlas-sportswear',
  'bosphorus-arena',
  'meridian-media',
  'caspian-logistics',
  'vantage-nutrition',
] as const;

export const SPONSORS: readonly SponsorSeed[] = [
  {
    slug: 'wtka-world-thai-kickboxing',
    displayName: 'WTKA - World Thai Kickboxing Association',
    country: 'DE',
    description:
      'World Thai Kickboxing Association (WTKA): international Thai kickboxing federation. Its head office in Neheim, Germany runs the championships, the coaching licences and the 2027 calendar. The badge shown here is the WTKA World Professional League.',
    websiteUrl: 'https://www.wtka-germany.com',
    contacts: [
      { kind: 'PHONE', label: 'Office', value: '+49 2932 8973330' },
      { kind: 'PHONE', label: 'Mobile', value: '+49 174 8075569' },
      { kind: 'WHATSAPP', label: null, value: '+49 152 08 38 67 47' },
      { kind: 'EMAIL', label: 'Office', value: 'wtka-germany@gmx.de' },
      { kind: 'INSTAGRAM', label: 'Salvatore Tiso (WTKA President)', value: '@salvatoretiso' },
    ],
  },
  {
    slug: 'super-sabaki-kai-kan',
    displayName: 'Super Sabaki Kai Kan Organization',
    country: 'IR',
    description:
      'Full-contact karate organisation of the Sabaki style (Super Sabaki Kai Kan), represented in Iran by Kancho Akbar Rohparvar.',
    websiteUrl: null,
    contacts: [
      {
        kind: 'LINKEDIN',
        label: 'Kancho Akbar Rohparvar (Representative)',
        value: 'in/kancho-akbar-rohparvar-660432128',
      },
    ],
  },
  {
    slug: 'ent-guclu-yapi-insaat',
    displayName: 'ENT Güçlü Yapı İnşaat',
    country: 'TR',
    description:
      'Construction contractor based in Istanbul: residential, commercial and industrial building projects, including the bored-pile (fore kazık) foundations in Arnavutköy.',
    websiteUrl: null,
    contacts: [
      { kind: 'INSTAGRAM', label: null, value: '@entyapiinsaat' },
      { kind: 'INSTAGRAM', label: 'Real estate', value: '@entgucluyap' },
      { kind: 'PHONE', label: 'Real estate office', value: '+90 531 338 3435' },
      { kind: 'PHONE', label: 'Real estate office', value: '+90 532 387 5018' },
    ],
  },
  {
    slug: 'wkc-world-kick-boxing-council',
    displayName: 'WKC - World Kick Boxing Council (CMK)',
    country: 'MX',
    description:
      'World Kick Boxing Council (Consejo Mundial de Kick Boxing, CMK), based in Mexico City: affiliated schools, instructors and athletes, referee and ring-official certification, and the official competition categories.',
    websiteUrl: 'https://worldkickboxingcouncil.org',
    contacts: [
      { kind: 'WHATSAPP', label: null, value: '+52 55 4439 4441' },
      { kind: 'FACEBOOK', label: null, value: 'ConsejoMundialDeKickBoxing' },
    ],
  },
  {
    slug: 'm-one-grand-muay-thai',
    displayName: 'M-ONE Grand Muay Thai',
    country: 'TH',
    description:
      'Muay Thai academy of the Lumpinee Boxing Stadium in Bangkok (Lumpinee Academy Grand Muay Thai by M-ONE): professional and recreational classes, and tickets to the Lumpinee and Rajadamnern fight nights.',
    websiteUrl: null,
    contacts: [
      { kind: 'PHONE', label: 'Lumpinee academy', value: '+66 81 657 7654' },
      { kind: 'PHONE', label: 'Office', value: '+66 89 796 9888' },
      { kind: 'EMAIL', label: null, value: 'than9888@gmail.com' },
      { kind: 'FACEBOOK', label: 'Lumpinee Academy', value: 'M1GrandMuayThai' },
      { kind: 'FACEBOOK', label: 'M-ONE', value: 'monegrandmuaythai' },
      { kind: 'FACEBOOK', label: 'M-one grand muaythai', value: 'monemuaythai' },
    ],
  },
];
