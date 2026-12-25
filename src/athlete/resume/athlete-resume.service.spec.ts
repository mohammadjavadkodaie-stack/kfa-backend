import { BadRequestException, NotFoundException } from '@nestjs/common';

import type { WeightClass } from '../profile/athlete-profile.repository';
import { parseAthleteProfileId } from './athlete-resume.dto';
import type {
  AthleteResumeRepository,
  ResumeRecord,
  ResumeResult,
} from './athlete-resume.repository';
import { AthleteResumeService } from './athlete-resume.service';

const ID = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-12-12T10:00:00.000Z');

let nextResultId = 0;

function result(overrides: Partial<ResumeResult> = {}): ResumeResult {
  nextResultId += 1;

  return {
    id: `22222222-2222-4222-8222-2222222222${String(nextResultId).padStart(2, '0')}`,
    eventName: 'National Championship',
    eventDate: new Date('2026-05-01T00:00:00.000Z'),
    points: 100,
    placement: null,
    weightClass: null,
    ...overrides,
  };
}

function record(overrides: Partial<ResumeRecord> = {}): ResumeRecord {
  return {
    athleteProfileId: ID,
    legalFirstName: 'Ada',
    legalLastName: 'Lovelace',
    nationality: 'PK',
    belt: 'Black belt',
    weightClass: 'kg57' as WeightClass,
    bio: 'Two-time national champion.',
    instagramHandle: 'ada.lovelace',
    wins: 12,
    losses: 3,
    reviewStatus: 'APPROVED',
    updatedAt: NOW,
    rank: 2,
    totalPoints: 1_365,
    postCount: 4,
    photoId: null,
    highlights: [],
    followerCount: 90,
    followingCount: 12,
    results: [],
    ...overrides,
  };
}

function build(row: ResumeRecord | null) {
  const repository: AthleteResumeRepository = {
    read: jest.fn().mockResolvedValue(row),
  };

  return { repository, service: new AthleteResumeService(repository) };
}

describe('public athlete resume', () => {
  it('serves an approved profile with every fact the page prints', async () => {
    const { service } = build(
      record({
        results: [
          result({ placement: 1 }),
          result({ placement: 1, eventName: 'Open Cup' }),
          result({ placement: 2 }),
          result({ placement: 3, weightClass: 'kg66' }),
          result({ placement: 7 }),
        ],
      }),
    );

    const view = await service.read(ID);

    expect(view).toEqual({
      athleteProfileId: ID,
      displayName: 'Ada Lovelace',
      country: 'PK',
      belt: 'Black belt',
      weightClass: 'kg57',
      rank: 2,
      totalPoints: 1_365,
      wins: 12,
      losses: 3,
      medals: { gold: 2, silver: 1, bronze: 1 },
      verified: true,
      postCount: 4,
      photoId: null,
      highlights: [],
      followerCount: 90,
      followingCount: 12,
      bio: 'Two-time national champion.',
      instagram: 'ada.lovelace',
      results: [
        {
          date: '2026-05-01',
          eventName: 'National Championship',
          weightClass: null,
          placement: 1,
          points: 100,
        },
        {
          date: '2026-05-01',
          eventName: 'Open Cup',
          weightClass: null,
          placement: 1,
          points: 100,
        },
        {
          date: '2026-05-01',
          eventName: 'National Championship',
          weightClass: null,
          placement: 2,
          points: 100,
        },
        {
          date: '2026-05-01',
          eventName: 'National Championship',
          weightClass: 'kg66',
          placement: 3,
          points: 100,
        },
        {
          date: '2026-05-01',
          eventName: 'National Championship',
          weightClass: null,
          placement: 7,
          points: 100,
        },
      ],
      updatedAt: NOW.toISOString(),
    });
  });

  it('answers the same 404 for a missing profile and an unpublished one', async () => {
    await expect(build(null).service.read(ID)).rejects.toBeInstanceOf(NotFoundException);

    for (const reviewStatus of ['DRAFT', 'PENDING', 'REJECTED'] as const) {
      await expect(build(record({ reviewStatus })).service.read(ID)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    }
  });

  it('leaves the optional facts out instead of inventing them', async () => {
    const view = await build(
      record({
        belt: null,
        weightClass: null,
        bio: null,
        instagramHandle: null,
        rank: null,
        totalPoints: null,
      }),
    ).service.read(ID);

    expect(view.belt).toBeNull();
    expect(view.weightClass).toBeNull();
    expect(view.bio).toBeNull();
    expect(view.instagram).toBeNull();
    expect(view.rank).toBeNull();
    expect(view.totalPoints).toBeNull();
    expect(view.medals).toEqual({ gold: 0, silver: 0, bronze: 0 });
  });

  it('refuses a path segment that is not a uuid', () => {
    expect(parseAthleteProfileId(ID)).toBe(ID);
    expect(() => parseAthleteProfileId('r-01')).toThrow(BadRequestException);
  });
});
