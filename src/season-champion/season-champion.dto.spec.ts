import { BadRequestException } from '@nestjs/common';

import {
  MAX_CHAMPION_HEADLINE_LENGTH,
  MAX_CHAMPION_SEARCH_LENGTH,
} from './season-champion.constants';
import { parseChampionSave, parseChampionSearchQuery } from './season-champion.dto';

const ATHLETE_ID = '6f0c0e2a-1b7a-4c39-9f8b-9f6a6b1c2d3e';

function body(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    athleteProfileId: ATHLETE_ID,
    headline: 'قهرمان فصل ۱۴۰۵',
    enabled: true,
    ...overrides,
  };
}

describe('parseChampionSave', () => {
  it('accepts one save and keeps every field', () => {
    expect(parseChampionSave(body())).toEqual({
      athleteProfileId: ATHLETE_ID,
      headline: 'قهرمان فصل ۱۴۰۵',
      enabled: true,
    });
  });

  it('flattens whitespace and drops control characters from the title', () => {
    expect(parseChampionSave(body({ headline: '  قهرمان\t\n فصل   ۱۴۰۵  ' })).headline).toBe(
      'قهرمان فصل ۱۴۰۵',
    );
  });

  it('refuses an unknown key instead of ignoring it', () => {
    expect(() => parseChampionSave(body({ title: 'قهرمان' }))).toThrow(BadRequestException);
  });

  it('refuses a missing field', () => {
    for (const key of ['athleteProfileId', 'headline', 'enabled']) {
      const value = body();
      delete value[key];
      expect(() => parseChampionSave(value)).toThrow(BadRequestException);
    }
  });

  it('refuses an athlete id that is not a UUID', () => {
    expect(() => parseChampionSave(body({ athleteProfileId: 'r-01' }))).toThrow(
      BadRequestException,
    );
  });

  it('refuses a blank title and one that is only whitespace', () => {
    expect(() => parseChampionSave(body({ headline: '' }))).toThrow(BadRequestException);
    expect(() => parseChampionSave(body({ headline: ' \u00a0\t ' }))).toThrow(BadRequestException);
  });

  it('refuses a title longer than the column and accepts the exact limit', () => {
    const limit = 'ب'.repeat(MAX_CHAMPION_HEADLINE_LENGTH);
    expect(parseChampionSave(body({ headline: limit })).headline).toHaveLength(
      MAX_CHAMPION_HEADLINE_LENGTH,
    );
    expect(() => parseChampionSave(body({ headline: `${limit}ب` }))).toThrow(BadRequestException);
  });

  it('refuses a non-boolean switch and a null body', () => {
    expect(() => parseChampionSave(body({ enabled: 'yes' }))).toThrow(BadRequestException);
    expect(() => parseChampionSave(null)).toThrow(BadRequestException);
  });
});

describe('parseChampionSearchQuery', () => {
  it('reads an absent or empty query as "no filter"', () => {
    expect(parseChampionSearchQuery({})).toBeNull();
    expect(parseChampionSearchQuery({ query: '' })).toBeNull();
    expect(parseChampionSearchQuery({ query: '   ' })).toBeNull();
    expect(parseChampionSearchQuery(undefined)).toBeNull();
  });

  it('trims and flattens the search text', () => {
    expect(parseChampionSearchQuery({ query: '  علی\t رضایی ' })).toBe('علی رضایی');
  });

  it('refuses a single letter, which would match everybody', () => {
    expect(() => parseChampionSearchQuery({ query: 'a' })).toThrow(BadRequestException);
  });

  it('refuses text past the cap and an unknown parameter', () => {
    expect(() =>
      parseChampionSearchQuery({ query: 'a'.repeat(MAX_CHAMPION_SEARCH_LENGTH + 1) }),
    ).toThrow(BadRequestException);
    expect(() => parseChampionSearchQuery({ q: 'ali' })).toThrow(BadRequestException);
  });
});
