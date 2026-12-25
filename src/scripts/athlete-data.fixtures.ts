/**
 * The real athletes the owner asked KFA to publish (stage 31), described in
 * one place so the import script carries everything it writes.
 *
 * The text is the athlete's own: names, event titles and honours stay in
 * Persian, exactly like a result entered from the staff panel.
 */

/** The four-slug vocabulary the resume and the standings print. */
export type SeedWeightClass = 'lightweight' | 'welterweight' | 'middleweight' | 'heavyweight';

/** One result of the resume: an event the athlete competed in. */
export interface AthleteResultSeed {
  readonly eventName: string;
  /** Calendar day, `YYYY-MM-DD`. */
  readonly eventDate: string;
  /** Podium place; null for an event the athlete entered without a medal. */
  readonly placement: number | null;
  readonly weightClass: SeedWeightClass;
  /** KFA ranking points, inside the 0..1000 window one result allows. */
  readonly points: number;
}

/** One line of the resume that is not a result. */
export interface AthleteHighlightSeed {
  readonly text: string;
}

export interface AthleteSeed {
  /** Latin account key; the athlete cannot sign in with it. */
  readonly username: string;
  readonly email: string;
  readonly firstName: string;
  readonly lastName: string;
  /** Calendar day the owner gave as age, resolved to a birth date. */
  readonly dateOfBirth: string;
  readonly gender: 'MALE' | 'FEMALE';
  /** ISO 3166-1 alpha-2. */
  readonly nationality: string;
  readonly countryOfResidence: string;
  readonly city: string;
  readonly weightKg: number;
  readonly weightClass: SeedWeightClass;
  /** The belt the athlete holds, printed next to the name. */
  readonly belt: string;
  /** One-line headline of the profile (160 characters at most). */
  readonly bio: string;
  readonly coachName: string;
  readonly wins: number;
  readonly losses: number;
  /** Handle alone, without `@`; null when the owner has not given one. */
  readonly instagramHandle: string | null;
  readonly results: readonly AthleteResultSeed[];
  readonly highlights: readonly AthleteHighlightSeed[];
}

/**
 * فرشته حسن‌زاده (Fereshteh Hassanzadeh) - 48 kg Muay Thai, the first
 * Iranian woman with a Muay Thai world gold (youth, Antalya 2019).
 *
 * The owner gave her age (24) and her event years but no calendar days, so her
 * birth date is the first of 2002 and every event day is the fixture's own
 * approximation inside that year: the year is the fact, the day can be
 * corrected from the staff panel later.
 */
export const KFA_ATHLETES: readonly AthleteSeed[] = [
  {
    username: 'fereshteh_hassanzadeh',
    email: 'fereshteh-hassanzadeh@kfa.example',
    firstName: 'فرشته',
    lastName: 'حسن زاده',
    dateOfBirth: '2002-01-01',
    gender: 'FEMALE',
    nationality: 'IR',
    countryOfResidence: 'IR',
    city: 'تهران',
    weightKg: 48,
    weightClass: 'lightweight',
    belt: 'خان ۹ موی تای',
    bio: 'اولین مدال طلای جهانی موی تای بانوان ایران؛ ملقب به دختر تاریخ‌ساز؛ ۸ دوره عضو تیم ملی',
    coachName: 'امید حسن زاده',
    wins: 0,
    losses: 0,
    instagramHandle: null,
    results: [
      {
        eventName: 'مسابقات جهانی جوانان ۲۰۱۹ آنتالیا',
        eventDate: '2019-09-22',
        placement: 1,
        weightClass: 'lightweight',
        points: 1000,
      },
      {
        eventName: 'مسابقات قهرمانی آسیا ۲۰۱۹ امارات',
        eventDate: '2019-11-16',
        placement: 1,
        weightClass: 'lightweight',
        points: 900,
      },
      {
        eventName: 'مسابقات جهانی ۲۰۲۱ تایلند',
        eventDate: '2021-12-05',
        placement: null,
        weightClass: 'lightweight',
        points: 250,
      },
      {
        eventName: 'مسابقات جهانی ۲۰۲۲ امارات',
        eventDate: '2022-05-29',
        placement: null,
        weightClass: 'lightweight',
        points: 250,
      },
      {
        eventName: 'مسابقات حرفه‌ای ترکیه ۲۰۲۲',
        eventDate: '2022-09-17',
        placement: 1,
        weightClass: 'lightweight',
        points: 600,
      },
      {
        eventName: 'جام باشگاه‌های امارات ۲۰۲۳',
        eventDate: '2023-05-20',
        placement: 2,
        weightClass: 'lightweight',
        points: 500,
      },
      {
        eventName: 'جام باشگاه‌های امارات ۲۰۲۴',
        eventDate: '2024-05-18',
        placement: 3,
        weightClass: 'lightweight',
        points: 400,
      },
      {
        eventName: 'مسابقات همبستگی کشورهای اسلامی ۲۰۲۵',
        eventDate: '2025-11-08',
        placement: 2,
        weightClass: 'lightweight',
        points: 700,
      },
      {
        eventName: 'مسابقات جهانی ۲۰۲۵ ترکیه',
        eventDate: '2025-12-06',
        placement: null,
        weightClass: 'lightweight',
        points: 300,
      },
      {
        eventName: 'مسابقات جهانی بزرگسالان ۲۰۲۶',
        eventDate: '2026-06-07',
        placement: 3,
        weightClass: 'lightweight',
        points: 800,
      },
    ],
    highlights: [
      { text: 'اولین مدال طلای جهانی در تاریخ موی تای بانوان ایران، ملقب به «دختر تاریخ‌ساز»' },
      { text: 'پرچمدار کاروان تیم ملی ایران در مسابقات جهانی ۲۰۱۹ و ۲۰۲۵' },
      { text: 'عضو هشت دوره تیم ملی موی تای ایران' },
      { text: 'قهرمان سه دوره متوالی وزن سبک ووشوی ایران' },
      { text: 'دعوت‌شده به تیم ملی جوانان ووشو' },
      { text: 'یک ماه حضور در کمپ حرفه‌ای ووشوی چین' },
      { text: 'خان ۹ موی تای' },
      { text: 'دان ۲ ووشو، دان ۲ تکواندو، دان ۲ کیک‌بوکس' },
      { text: 'شروع ورزش از هفت‌سالگی زیر نظر پدر و مربی‌اش، امید حسن‌زاده' },
    ],
  },
];

/** What a picture is on the profile: the portrait (`main`) or one post. */
export type AthletePhotoRole = 'main' | 'post';

/** One picture of one athlete, keyed by the account it belongs to. */
export interface AthletePhotoSeed {
  readonly username: string;
  readonly role: AthletePhotoRole;
  /** Position of a post, ignored for the main photo. */
  readonly order: number;
  /** Key of `ATHLETE_PHOTOS`; the bytes live in that fixture. */
  readonly photoKey: string;
  readonly caption: string | null;
}

export const KFA_ATHLETE_PHOTOS: readonly AthletePhotoSeed[] = [
  { username: 'fereshteh_hassanzadeh', role: 'main', order: 0, photoKey: 'main', caption: null },
  {
    username: 'fereshteh_hassanzadeh',
    role: 'post',
    order: 0,
    photoKey: 'post-1',
    caption: 'شادی قهرمانی در رینگ مسابقه',
  },
  {
    username: 'fereshteh_hassanzadeh',
    role: 'post',
    order: 1,
    photoKey: 'post-2',
    caption: 'اعلام پیروزی در مسابقات جهانی',
  },
];
