/**
 * The demo content the seed plants in the database (stage 24).
 *
 * Every name here is invented on purpose: no row describes a real athlete, a
 * real event or a real sponsor. The rows are the same ones the frontend demo
 * fixture used to carry, so a page that read the mock before reads the same
 * content from PostgreSQL now.
 */

export type DemoAgeGroup = 'junior' | 'senior' | 'veteran';
export type DemoGender = 'male' | 'female';
export type DemoWeightClass = 'lightweight' | 'welterweight' | 'middleweight' | 'heavyweight';

export interface DemoAthlete {
  /** Their place in the standings the seed builds from the points. */
  readonly rank: number;
  /** The place they held before, for the movement arrow; null when unranked. */
  readonly previousRank: number | null;
  readonly firstName: string;
  readonly lastName: string;
  /** ISO 3166-1 alpha-2. */
  readonly country: string;
  readonly points: number;
  readonly weightClass: DemoWeightClass;
  readonly ageGroup: DemoAgeGroup;
  readonly gender: DemoGender;
}

/** The birth date each age group is seeded with; it keeps the group for years. */
export const DEMO_BIRTH_DATES: Record<DemoAgeGroup, string> = {
  junior: '2010-04-12',
  senior: '1996-06-18',
  veteran: '1980-02-25',
};

/** The host city printed for each nationality, so a card is never just a code. */
export const DEMO_CITIES: Record<string, string> = {
  AR: 'Buenos Aires',
  AZ: 'Baku',
  BG: 'Sofia',
  BR: 'Rio de Janeiro',
  CZ: 'Prague',
  DE: 'Berlin',
  DK: 'Copenhagen',
  EE: 'Tallinn',
  ES: 'Madrid',
  FI: 'Helsinki',
  FR: 'Paris',
  GH: 'Accra',
  HR: 'Zagreb',
  IQ: 'Baghdad',
  JP: 'Tokyo',
  KE: 'Nairobi',
  KZ: 'Almaty',
  MA: 'Casablanca',
  NL: 'Amsterdam',
  NO: 'Oslo',
  PL: 'Warsaw',
  PT: 'Lisbon',
  RS: 'Belgrade',
  SI: 'Ljubljana',
  SE: 'Stockholm',
  TR: 'Istanbul',
};

export const DEMO_ATHLETES: readonly DemoAthlete[] = [
  {
    rank: 1,
    previousRank: 3,
    firstName: 'Arda',
    lastName: 'Vennik',
    country: 'TR',
    points: 1420,
    weightClass: 'lightweight',
    ageGroup: 'senior',
    gender: 'male',
  },
  {
    rank: 2,
    previousRank: 1,
    firstName: 'Milan',
    lastName: 'Dorek',
    country: 'CZ',
    points: 1365,
    weightClass: 'welterweight',
    ageGroup: 'senior',
    gender: 'male',
  },
  {
    rank: 3,
    previousRank: null,
    firstName: 'Nadia',
    lastName: 'Veresk',
    country: 'NO',
    points: 1310,
    weightClass: 'middleweight',
    ageGroup: 'senior',
    gender: 'female',
  },
  {
    rank: 4,
    previousRank: 7,
    firstName: 'Ilya',
    lastName: 'Sorven',
    country: 'KZ',
    points: 1275,
    weightClass: 'lightweight',
    ageGroup: 'veteran',
    gender: 'male',
  },
  {
    rank: 5,
    previousRank: 3,
    firstName: 'Lena',
    lastName: 'Brovik',
    country: 'NL',
    points: 1240,
    weightClass: 'heavyweight',
    ageGroup: 'junior',
    gender: 'female',
  },
  {
    rank: 6,
    previousRank: 8,
    firstName: 'Selin',
    lastName: 'Marvo',
    country: 'TR',
    points: 1205,
    weightClass: 'middleweight',
    ageGroup: 'junior',
    gender: 'female',
  },
  {
    rank: 7,
    previousRank: 6,
    firstName: 'Tobias',
    lastName: 'Vrenn',
    country: 'DE',
    points: 1180,
    weightClass: 'heavyweight',
    ageGroup: 'senior',
    gender: 'male',
  },
  {
    rank: 8,
    previousRank: 12,
    firstName: 'Amara',
    lastName: 'Kesin',
    country: 'KE',
    points: 1155,
    weightClass: 'lightweight',
    ageGroup: 'senior',
    gender: 'female',
  },
  {
    rank: 9,
    previousRank: 9,
    firstName: 'Dorian',
    lastName: 'Malvek',
    country: 'FR',
    points: 1130,
    weightClass: 'welterweight',
    ageGroup: 'veteran',
    gender: 'male',
  },
  {
    rank: 10,
    previousRank: null,
    firstName: 'Yuki',
    lastName: 'Tanshe',
    country: 'JP',
    points: 1105,
    weightClass: 'middleweight',
    ageGroup: 'senior',
    gender: 'female',
  },
  {
    rank: 11,
    previousRank: 14,
    firstName: 'Rafael',
    lastName: 'Ormaz',
    country: 'BR',
    points: 1080,
    weightClass: 'heavyweight',
    ageGroup: 'senior',
    gender: 'male',
  },
  {
    rank: 12,
    previousRank: 10,
    firstName: 'Petra',
    lastName: 'Velun',
    country: 'PL',
    points: 1055,
    weightClass: 'lightweight',
    ageGroup: 'junior',
    gender: 'female',
  },
  {
    rank: 13,
    previousRank: 13,
    firstName: 'Ozan',
    lastName: 'Terliz',
    country: 'TR',
    points: 1030,
    weightClass: 'welterweight',
    ageGroup: 'senior',
    gender: 'male',
  },
  {
    rank: 14,
    previousRank: 17,
    firstName: 'Halina',
    lastName: 'Brost',
    country: 'HR',
    points: 1005,
    weightClass: 'middleweight',
    ageGroup: 'veteran',
    gender: 'female',
  },
  {
    rank: 15,
    previousRank: 11,
    firstName: 'Emre',
    lastName: 'Kavul',
    country: 'TR',
    points: 980,
    weightClass: 'lightweight',
    ageGroup: 'senior',
    gender: 'male',
  },
  {
    rank: 16,
    previousRank: null,
    firstName: 'Noor',
    lastName: 'Sadevi',
    country: 'IQ',
    points: 955,
    weightClass: 'heavyweight',
    ageGroup: 'junior',
    gender: 'female',
  },
  {
    rank: 17,
    previousRank: 19,
    firstName: 'Lars',
    lastName: 'Hovden',
    country: 'SE',
    points: 930,
    weightClass: 'welterweight',
    ageGroup: 'senior',
    gender: 'male',
  },
  {
    rank: 18,
    previousRank: 16,
    firstName: 'Mira',
    lastName: 'Solano',
    country: 'ES',
    points: 905,
    weightClass: 'middleweight',
    ageGroup: 'junior',
    gender: 'female',
  },
  {
    rank: 19,
    previousRank: 19,
    firstName: 'Kwame',
    lastName: 'Astori',
    country: 'GH',
    points: 880,
    weightClass: 'heavyweight',
    ageGroup: 'veteran',
    gender: 'male',
  },
  {
    rank: 20,
    previousRank: 23,
    firstName: 'Ingrid',
    lastName: 'Valev',
    country: 'EE',
    points: 855,
    weightClass: 'lightweight',
    ageGroup: 'senior',
    gender: 'female',
  },
  {
    rank: 21,
    previousRank: 18,
    firstName: 'Samir',
    lastName: 'Dovlan',
    country: 'AZ',
    points: 830,
    weightClass: 'welterweight',
    ageGroup: 'junior',
    gender: 'male',
  },
  {
    rank: 22,
    previousRank: null,
    firstName: 'Talia',
    lastName: 'Renko',
    country: 'SI',
    points: 805,
    weightClass: 'middleweight',
    ageGroup: 'senior',
    gender: 'female',
  },
  {
    rank: 23,
    previousRank: 26,
    firstName: 'Bogdan',
    lastName: 'Ruzic',
    country: 'RS',
    points: 780,
    weightClass: 'heavyweight',
    ageGroup: 'senior',
    gender: 'male',
  },
  {
    rank: 24,
    previousRank: 22,
    firstName: 'Ayse',
    lastName: 'Golven',
    country: 'TR',
    points: 755,
    weightClass: 'lightweight',
    ageGroup: 'veteran',
    gender: 'female',
  },
  {
    rank: 25,
    previousRank: 25,
    firstName: 'Mateo',
    lastName: 'Priven',
    country: 'AR',
    points: 730,
    weightClass: 'welterweight',
    ageGroup: 'senior',
    gender: 'male',
  },
  {
    rank: 26,
    previousRank: 29,
    firstName: 'Farah',
    lastName: 'Nedir',
    country: 'MA',
    points: 705,
    weightClass: 'middleweight',
    ageGroup: 'veteran',
    gender: 'female',
  },
  {
    rank: 27,
    previousRank: 24,
    firstName: 'Jonas',
    lastName: 'Kieler',
    country: 'DK',
    points: 680,
    weightClass: 'heavyweight',
    ageGroup: 'junior',
    gender: 'male',
  },
  {
    rank: 28,
    previousRank: null,
    firstName: 'Vera',
    lastName: 'Lindsk',
    country: 'FI',
    points: 655,
    weightClass: 'lightweight',
    ageGroup: 'senior',
    gender: 'female',
  },
  {
    rank: 29,
    previousRank: 31,
    firstName: 'Hugo',
    lastName: 'Ferraz',
    country: 'PT',
    points: 630,
    weightClass: 'welterweight',
    ageGroup: 'veteran',
    gender: 'male',
  },
  {
    rank: 30,
    previousRank: 30,
    firstName: 'Nina',
    lastName: 'Ostrov',
    country: 'BG',
    points: 605,
    weightClass: 'middleweight',
    ageGroup: 'senior',
    gender: 'female',
  },
];

export interface DemoEvent {
  readonly id: string;
  readonly name: string;
  readonly city: string;
  /** ISO 3166-1 alpha-2. */
  readonly country: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly status: 'OPEN' | 'FULL';
}

/** Fixed ids, so re-running the seed updates the same six events. */
export const DEMO_EVENTS: readonly DemoEvent[] = [
  {
    id: '6f1d0a00-0000-4000-8000-000000000001',
    name: 'KFA International Championship 2027',
    city: 'Istanbul',
    country: 'TR',
    startsAt: '2027-05-14',
    endsAt: '2027-05-20',
    status: 'OPEN',
  },
  {
    id: '6f1d0a00-0000-4000-8000-000000000002',
    name: 'KFA Open Series 2027',
    city: 'Valmar',
    country: 'TR',
    startsAt: '2027-09-10',
    endsAt: '2027-09-12',
    status: 'FULL',
  },
  {
    id: '6f1d0a00-0000-4000-8000-000000000003',
    name: 'KFA Regional Cup 2027',
    city: 'Norhaven',
    country: 'TR',
    startsAt: '2027-11-05',
    endsAt: '2027-11-07',
    status: 'OPEN',
  },
  {
    id: '6f1d0a00-0000-4000-8000-000000000004',
    name: 'KFA Junior Grand Prix 2028',
    city: 'Baku',
    country: 'AZ',
    startsAt: '2028-02-18',
    endsAt: '2028-02-20',
    status: 'OPEN',
  },
  {
    id: '6f1d0a00-0000-4000-8000-000000000005',
    name: 'KFA Continental Masters 2028',
    city: 'Almaty',
    country: 'KZ',
    startsAt: '2028-03-22',
    endsAt: '2028-03-24',
    status: 'FULL',
  },
  {
    id: '6f1d0a00-0000-4000-8000-000000000006',
    name: 'KFA Season Final 2028',
    city: 'Istanbul',
    country: 'TR',
    startsAt: '2028-06-08',
    endsAt: '2028-06-11',
    status: 'OPEN',
  },
];

export const DEMO_STATS = {
  countries: 64,
  athletes: '1,200+',
  weightClasses: 18,
  prizePool: '$250K',
} as const;

export interface DemoCompany {
  readonly slug: string;
  readonly displayName: string;
  readonly kind: 'ORGANIZER' | 'SPONSOR' | 'PARTNER' | 'OTHER';
  readonly description: string;
  readonly websiteUrl: string | null;
}

export const DEMO_COMPANIES: readonly DemoCompany[] = [
  {
    slug: 'kfa-federation',
    displayName: 'KFA Federation',
    kind: 'ORGANIZER',
    description:
      'Placeholder profile for the KFA federation. Real details arrive with the backend.',
    websiteUrl: 'https://example.com',
  },
  {
    slug: 'atlas-sportswear',
    displayName: 'Atlas Sportswear',
    kind: 'SPONSOR',
    description: 'Competition gi and protective gear for every KFA championship.',
    websiteUrl: null,
  },
  {
    slug: 'bosphorus-arena',
    displayName: 'Bosphorus Arena',
    kind: 'PARTNER',
    description: 'Host venue partner for the international championship series.',
    websiteUrl: null,
  },
  {
    slug: 'meridian-media',
    displayName: 'Meridian Media',
    kind: 'PARTNER',
    description: 'Live broadcast and streaming production across the season.',
    websiteUrl: null,
  },
  {
    slug: 'caspian-logistics',
    displayName: 'Caspian Logistics',
    kind: 'PARTNER',
    description: 'Travel, freight and equipment logistics for visiting delegations.',
    websiteUrl: null,
  },
  {
    slug: 'vantage-nutrition',
    displayName: 'Vantage Nutrition',
    kind: 'SPONSOR',
    description: 'Hydration and recovery support for competing athletes.',
    websiteUrl: null,
  },
];

/** The championship title the champion card prints. */
export const DEMO_CHAMPION_HEADLINE = 'KFA World Champion 2026';

/** The one result seeded for every demo athlete, dated and named the same way. */
export const DEMO_RESULT_EVENT_NAME = 'KFA World Series 2026';
export const DEMO_RESULT_EVENT_DATE = '2026-10-10';
