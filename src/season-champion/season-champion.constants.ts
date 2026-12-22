/**
 * The shape of the home page's season-champion card.
 *
 * One athlete is held up at a time, so there is no list, no order and no cap to
 * argue about. The headline is the championship title the card prints - short
 * enough to stay one line on a phone - and the search stops at a page of names,
 * because an admin picks from it rather than reading it.
 */

/** Longest championship title the column holds. */
export const MAX_CHAMPION_HEADLINE_LENGTH = 120;

/** Longest text the athlete search accepts. */
export const MAX_CHAMPION_SEARCH_LENGTH = 60;

/** Shortest text the athlete search accepts; one letter matches everyone. */
export const MIN_CHAMPION_SEARCH_LENGTH = 2;

/** Most names one search answer carries. */
export const CHAMPION_SEARCH_LIMIT = 20;
