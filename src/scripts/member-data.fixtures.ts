/**
 * The KFA board members the owner sent (stage 30).
 *
 * Name, display order, the role in four languages and - for the president only
 * - the biography he wrote in Turkish together with its Persian, English and
 * Arabic translations. `photoKey` names the embedded portrait in
 * `member-photos.fixtures.ts`.
 */
export interface MemberSeed {
  /** Key of the embedded portrait in `MEMBER_PHOTOS`. */
  readonly photoKey: string;
  /** The name exactly as it is printed on the site, Turkish letters included. */
  readonly fullName: string;
  /** Smaller shows first; the president carries 1. */
  readonly position: number;
  readonly roleFa: string;
  readonly roleEn: string;
  readonly roleTr: string;
  readonly roleAr: string;
  /** The biography, or `null` for every member who did not write one. */
  readonly bioFa: string | null;
  readonly bioEn: string | null;
  readonly bioTr: string | null;
  readonly bioAr: string | null;
}

const PRESIDENT_BIO_FA = [
  'مربی کیک‌بوکسینگ و برگزارکننده مسابقات',
  '',
  '۱۶ سال است که در رینگ هستم. قهرمانی‌هایی که به‌عنوان ورزشکار به دست آوردم، امروز به‌عنوان مربی و برگزارکننده برای راهنمایی جوانان به کار می‌آورم. برای من کیک‌بوکسینگ فقط یک ورزش نیست؛ یعنی نظم، شخصیت و یک ایستادگی در زندگی.',
  '',
  'هدفم پرورش ورزشکارانی قوی، بااخلاق و تسلیم‌ناپذیر است.',
].join('\n');

const PRESIDENT_BIO_EN = [
  'Kickboxing Coach & Event Organizer',
  '',
  'I have been in the ring for 16 years. The championships I won as an athlete are now what I use to guide young people as a coach and organizer. For me, kickboxing is not just a sport; it means discipline, character and a stance in life.',
  '',
  'My goal is to raise strong, principled athletes who never give up.',
].join('\n');

const PRESIDENT_BIO_TR = [
  'Kick Boks Antrenörü & Organizasyon Sahibi',
  '',
  '16 yıldır ringlerin içindeyim. Sporcu olarak kazandığım şampiyonlukları, bugün antrenör ve organizatör olarak gençlere yol göstermek için kullanıyorum. Benim için kick boks sadece bir spor değil; disiplin, karakter ve hayata duruş demek.',
  '',
  'Amacım; güçlü, ahlaklı ve pes etmeyen sporcular yetiştirmek.',
].join('\n');

const PRESIDENT_BIO_AR = [
  'مدرب كيك بوكسينغ ومنظم بطولات',
  '',
  'أنا داخل الحلبة منذ 16 عامًا. الألقاب التي حققتها كلاعب أصبحت اليوم ما أستخدمه لقيادة الشباب كمدرب ومنظم. بالنسبة لي، الكيك بوكسينغ ليس مجرد رياضة؛ بل يعني الانضباط والشخصية والثبات في الحياة.',
  '',
  'هدفي هو إعداد رياضيين أقوياء وذوي أخلاق لا يستسلمون.',
].join('\n');

export const KFA_MEMBERS: readonly MemberSeed[] = [
  {
    photoKey: 'nurettin-kaan-ucar',
    fullName: 'Nurettin Kaan Uçar',
    position: 1,
    roleFa: 'رئیس',
    roleEn: 'President',
    roleTr: 'Başkan',
    roleAr: 'الرئيس',
    bioFa: PRESIDENT_BIO_FA,
    bioEn: PRESIDENT_BIO_EN,
    bioTr: PRESIDENT_BIO_TR,
    bioAr: PRESIDENT_BIO_AR,
  },
  {
    photoKey: 'milat-rostami',
    fullName: 'Milat Rostami',
    position: 2,
    roleFa: 'نایب‌رئیس',
    roleEn: 'Vice President',
    roleTr: 'Başkan Yardımcısı',
    roleAr: 'نائب الرئيس',
    bioFa: null,
    bioEn: null,
    bioTr: null,
    bioAr: null,
  },
  {
    photoKey: 'yuksel-altilar',
    fullName: 'Yüksel Altılar',
    position: 3,
    roleFa: 'عضو هیئت‌رئیسه',
    roleEn: 'Board Member',
    roleTr: 'Yönetim Kurulu Üyesi',
    roleAr: 'عضو مجلس الإدارة',
    bioFa: null,
    bioEn: null,
    bioTr: null,
    bioAr: null,
  },
  {
    photoKey: 'emrah-tanriverdi',
    fullName: 'Emrah Tanrıverdi',
    position: 4,
    roleFa: 'عضو هیئت‌رئیسه',
    roleEn: 'Board Member',
    roleTr: 'Yönetim Kurulu Üyesi',
    roleAr: 'عضو مجلس الإدارة',
    bioFa: null,
    bioEn: null,
    bioTr: null,
    bioAr: null,
  },
  {
    photoKey: 'yigitcan-dagilgan',
    fullName: 'Yiğitcan Dağılgan',
    position: 5,
    roleFa: 'مسئول رسانه',
    roleEn: 'Media Officer',
    roleTr: 'Medya Sorumlusu',
    roleAr: 'مسؤول الإعلام',
    bioFa: null,
    bioEn: null,
    bioTr: null,
    bioAr: null,
  },
];
