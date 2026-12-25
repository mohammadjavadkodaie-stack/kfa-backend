import { NotFoundException } from '@nestjs/common';
import { ageGroupOf, ageInYears, birthRangeOf, yearsBefore } from './public-content.constants';
import type {
  AthletesFilter,
  PublicAthleteRow,
  PublicContentRepository,
  PublicEventRow,
  PublicStandingsRow,
  PublicStatsRow,
  StandingsFilter,
} from './public-content.repository';
import { PublicContentService } from './public-content.service';

const PROFILE_A = '11111111-1111-4111-8111-111111111111';
const PROFILE_B = '22222222-2222-4222-8222-222222222222';
const EVENT_A = '33333333-3333-4333-8333-333333333331';
const EVENT_B = '33333333-3333-4333-8333-333333333332';
const TODAY = new Date('2026-12-22T00:00:00.000Z');

function standingsRow(overrides: Partial<PublicStandingsRow> = {}): PublicStandingsRow {
  return {
    athleteProfileId: PROFILE_A,
    rank: 1,
    previousRank: 3,
    totalPoints: 1420,
    legalFirstName: 'Arda',
    legalLastName: 'Vennik',
    country: 'TR',
    weightClass: 'kg57',
    gender: 'male',
    dateOfBirth: new Date('1996-06-18T00:00:00.000Z'),
    ...overrides,
  };
}

function athleteRow(overrides: Partial<PublicAthleteRow> = {}): PublicAthleteRow {
  const row = standingsRow();

  return {
    athleteProfileId: row.athleteProfileId,
    legalFirstName: row.legalFirstName,
    legalLastName: row.legalLastName,
    country: row.country,
    rank: row.rank,
    weightClass: row.weightClass,
    gender: row.gender,
    photoId: null,
    ...overrides,
  };
}

function eventRow(overrides: Partial<PublicEventRow> = {}): PublicEventRow {
  return {
    id: EVENT_A,
    name: 'KFA International Championship 2027',
    city: 'Istanbul',
    country: 'TR',
    startsAt: new Date('2027-05-14T00:00:00.000Z'),
    endsAt: new Date('2027-05-20T00:00:00.000Z'),
    status: 'OPEN',
    ...overrides,
  };
}

class FakeRepository implements PublicContentRepository {
  events: PublicEventRow[] = [eventRow(), eventRow({ id: EVENT_B })];
  stats: PublicStatsRow | null = {
    countries: 64,
    athletes: '1,200+',
    weightClasses: 17,
    prizePool: '$250K',
  };
  standings: PublicStandingsRow[] = [
    standingsRow(),
    standingsRow({
      athleteProfileId: PROFILE_B,
      rank: 2,
      previousRank: null,
      legalFirstName: 'Nadia',
      legalLastName: 'Veresk',
      country: 'NO',
      gender: 'female',
      dateOfBirth: new Date('2010-04-12T00:00:00.000Z'),
    }),
  ];
  athletes: PublicAthleteRow[] = [
    athleteRow(),
    athleteRow({ athleteProfileId: PROFILE_B, rank: 2 }),
  ];
  countries = ['NO', 'TR'];
  calls: string[] = [];
  lastStandingsFilter: StandingsFilter | undefined;
  lastAthletesFilter: AthletesFilter | undefined;
  lastToday: Date | undefined;
  skip = 0;
  take = 10;

  async listEvents(limit: number, cursor: string | undefined, status: 'OPEN' | 'FULL' | undefined) {
    this.calls.push(`events:${String(limit)}:${cursor ?? '-'}:${status ?? '-'}`);
    return this.events.slice(0, limit + 1);
  }

  async readStats() {
    this.calls.push('stats');
    return this.stats;
  }

  async countStandings(filter: StandingsFilter, today: Date) {
    this.lastStandingsFilter = filter;
    this.lastToday = today;
    return this.standings.length;
  }

  async listStandings(filter: StandingsFilter, today: Date, skip: number, take: number) {
    this.lastStandingsFilter = filter;
    this.lastToday = today;
    this.skip = skip;
    this.take = take;
    return this.standings.slice(skip, skip + take);
  }

  async listAthletes(filter: AthletesFilter, limit: number, _cursor: string | undefined) {
    this.lastAthletesFilter = filter;
    return this.athletes.slice(0, limit + 1);
  }

  async countAthletes(filter: AthletesFilter) {
    this.lastAthletesFilter = filter;
    return this.athletes.length;
  }

  async listCountries() {
    return this.countries;
  }
}

function createService(): { service: PublicContentService; repository: FakeRepository } {
  const repository = new FakeRepository();

  return { service: new PublicContentService(repository), repository };
}

describe('age groups', () => {
  it('counts whole years the way a birthday works', () => {
    expect(ageInYears(new Date('1996-12-22T00:00:00.000Z'), TODAY)).toBe(30);
    expect(ageInYears(new Date('1996-12-23T00:00:00.000Z'), TODAY)).toBe(29);
  });

  it('derives the group from the birth date on the day of the birthday', () => {
    expect(ageGroupOf(new Date('2008-12-23T00:00:00.000Z'), TODAY)).toBe('junior');
    expect(ageGroupOf(new Date('2008-12-22T00:00:00.000Z'), TODAY)).toBe('senior');
    expect(ageGroupOf(new Date('1986-12-22T00:00:00.000Z'), TODAY)).toBe('veteran');
  });

  it('partitions every birth date between the three windows', () => {
    expect(birthRangeOf('junior', TODAY)).toEqual({ after: yearsBefore(TODAY, 18) });
    expect(birthRangeOf('senior', TODAY)).toEqual({
      after: yearsBefore(TODAY, 40),
      onOrBefore: yearsBefore(TODAY, 18),
    });
    expect(birthRangeOf('veteran', TODAY)).toEqual({ onOrBefore: yearsBefore(TODAY, 40) });
  });
});

describe('public content service', () => {
  it('pages the calendar and points the cursor at the next page', async () => {
    const { service, repository } = createService();
    repository.events = [eventRow(), eventRow({ id: EVENT_B })];

    const page = await service.events({ limit: 1, cursor: undefined, status: 'OPEN' });

    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ id: EVENT_A, startsAt: '2027-05-14', status: 'OPEN' });
    expect(page.nextCursor).toBe(EVENT_A);
    expect(repository.calls).toContain('events:1:-:OPEN');
  });

  it('ends the calendar with a null cursor', async () => {
    const { service } = createService();
    const page = await service.events({ limit: 10, cursor: undefined, status: undefined });

    expect(page.items).toHaveLength(2);
    expect(page.nextCursor).toBeNull();
  });

  it('returns the stats row, and a 404 when the row is missing', async () => {
    const { service, repository } = createService();

    expect(await service.stats()).toEqual({
      countries: 64,
      athletes: '1,200+',
      weightClasses: 17,
      prizePool: '$250K',
    });

    repository.stats = null;

    await expect(service.stats()).rejects.toBeInstanceOf(NotFoundException);
  });

  it('maps a standings row with its name and derived age group', async () => {
    const { service } = createService();
    const page = await service.standings({ page: 1, pageSize: 10 }, TODAY);

    expect(page).toEqual({
      rows: [
        {
          id: PROFILE_A,
          rank: 1,
          previousRank: 3,
          name: 'Arda Vennik',
          country: 'TR',
          points: 1420,
          weightClass: 'kg57',
          ageGroup: 'senior',
          gender: 'male',
        },
        expect.objectContaining({ id: PROFILE_B, name: 'Nadia Veresk', ageGroup: 'junior' }),
      ],
      total: 2,
      page: 1,
      pageSize: 10,
    });
  });

  it('clamps an out-of-range page to the last one', async () => {
    const { service, repository } = createService();
    const page = await service.standings({ page: 99, pageSize: 1 }, TODAY);

    expect(page.page).toBe(2);
    expect(repository.skip).toBe(1);
    expect(page.rows).toHaveLength(1);
  });

  it('hands the filters to the repository', async () => {
    const { service, repository } = createService();

    await service.standings(
      {
        page: 1,
        pageSize: 10,
        q: 'nadia',
        weightClass: 'kg75',
        ageGroup: 'senior',
        gender: 'female',
      },
      TODAY,
    );

    expect(repository.lastStandingsFilter).toEqual({
      q: 'nadia',
      weightClass: 'kg75',
      ageGroup: 'senior',
      gender: 'female',
    });
  });

  it('pages the directory and reports the filtered total', async () => {
    const { service } = createService();
    const page = await service.athletes({ limit: 1, cursor: undefined });

    expect(page.items).toEqual([
      {
        athleteProfileId: PROFILE_A,
        displayName: 'Arda Vennik',
        country: 'TR',
        rank: 1,
        weightClass: 'kg57',
        gender: 'male',
        photoId: null,
      },
    ]);
    expect(page.nextCursor).toBe(PROFILE_A);
    expect(page.total).toBe(2);
  });

  it('offers the filter vocabulary and the directory countries', async () => {
    const { service } = createService();

    expect(service.categories()).toEqual({
      weightClasses: [
        'kg45',
        'kg48',
        'kg51',
        'kg54',
        'kg57',
        'kg60',
        'kg63',
        'kg66',
        'kg69',
        'kg72',
        'kg75',
        'kg78',
        'kg81',
        'kg84',
        'kg87',
        'kg90',
        'kg90plus',
      ],
      ageGroups: ['junior', 'senior', 'veteran'],
      genders: ['male', 'female'],
    });
    expect(await service.countries()).toEqual(['NO', 'TR']);
  });
});
