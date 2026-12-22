/**
 * The shape of the home page hero.
 *
 * A carousel with more than a handful of slides is a slideshow nobody watches,
 * so the panel refuses the ninth row. The picture cap is the size a phone camera
 * produces after the browser has scaled it down; a hero picture is cached and
 * served from the API, so it is deliberately small.
 */

/** Most slides the home page may hold. */
export const MAX_HERO_SLIDES = 8;

/** Largest hero picture the panel accepts (4 MiB). */
export const MAX_HERO_IMAGE_BYTES = 4 * 1024 * 1024;

/** The raw parser reads only these three types; the bytes decide the real one. */
export const HERO_IMAGE_MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

/** Longest title, subtitle and button label the columns hold. */
export const MAX_HERO_TITLE_LENGTH = 120;
export const MAX_HERO_SUBTITLE_LENGTH = 160;
export const MAX_HERO_CTA_LABEL_LENGTH = 60;
export const MAX_HERO_CTA_HREF_LENGTH = 300;
