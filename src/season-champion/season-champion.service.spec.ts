import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PinoLogger } from 'nestjs-pino';

import type { AuditService } from '../audit/audit.service';
import type { PolicySubject } from '../auth/policy/access-policy';
import { Role } from '../auth/roles';
import type { PrismaService } from '../database/prisma.service';
import { CHAMPION_SEARCH_LIMIT } from './season-champion.constants';
import type {
  ChampionProfileRecord,
  SeasonChampionRecord,
  SeasonChampionRepository,
  SeasonChampionWrite,
} from './season-champion.repository';
import { SEASON_CHAMPION_AUDIT_ACTIONS, SeasonChampionService } from './season-champion.service';

const ACTOR: PolicySubject = { id: '11111111-1111-4111-8111-111111111111', role: Role.ADMIN };
const CONTEXT = { requestId: 'req-1', ip: '203.0.113.9' };
const NOW = new Date('2026-12-12T10:00:00.000Z');

function uuid(n: number): string {
  const tail = String(n).padStart(12, '0');
  return `00000000-0000-4000-8000-${tail}`;
}

function profile(overrides: Partial<ChampionProfileRecord> = {}): ChampionProfileRecord {
  return {
    athleteProfileId: uuid(1),
    legalFirstName: 'علی',
    legalLastName: 'رضایی',
    nationality: 'IR',
    belt: 'مشکی',
    weightClass: 'middleweight',
    reviewStatus: 'APPROVED',
    rank: 1,
    totalPoints: 420,
    medals: { gold: 2, silver: 1, bronze: 0 },
    photoId: uuid(9),
    ...overrides,
  };
}

/** An in-memory stand-in for the one row and the profile reads. */
class FakeRepository implements SeasonChampionRepository {
  row: SeasonChampionRecord | null = null;
  profiles: ChampionProfileRecord[] = [];
  lastTx: unknown = 'none';
  lastWrite: SeasonChampionWrite | null = null;

  read(): Promise<SeasonChampionRecord | null> {
    return Promise.resolve(this.row);
  }

  write(input: SeasonChampionWrite, tx?: unknown): Promise<SeasonChampionRecord> {
    this.lastTx = tx ?? 'none';
    this.lastWrite = input;
    const chosen = this.profiles.find((item) => item.athleteProfileId === input.athleteProfileId);

    if (chosen === undefined) return Promise.reject(new Error('missing profile'));

    this.row = {
      headline: input.headline,
      enabled: input.enabled,
      updatedAt: NOW,
      profile: chosen,
    };

    return Promise.resolve(this.row);
  }

  clear(): Promise<void> {
    this.row = null;
    return Promise.resolve();
  }

  readProfile(athleteProfileId: string): Promise<ChampionProfileRecord | null> {
    return Promise.resolve(
      this.profiles.find((item) => item.athleteProfileId === athleteProfileId) ?? null,
    );
  }

  searchApproved(query: string | null, limit: number): Promise<ChampionProfileRecord[]> {
    const tokens = query === null ? [] : query.split(' ');
    const rows = this.profiles
      .filter((item) => item.reviewStatus === 'APPROVED')
      .filter((item) =>
        tokens.every(
          (token) => item.legalFirstName.includes(token) || item.legalLastName.includes(token),
        ),
      );

    return Promise.resolve(rows.slice(0, limit));
  }
}

const TX = { marker: 'tx' };

function build(options: { auditFails?: boolean } = {}) {
  const repository = new FakeRepository();
  const record = options.auditFails
    ? jest.fn().mockRejectedValue(new Error('audit store is down'))
    : jest.fn().mockResolvedValue({});
  const transaction = jest.fn((run: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
    run(TX as unknown as Prisma.TransactionClient),
  );
  const service = new SeasonChampionService(
    repository,
    { record } as unknown as AuditService,
    { $transaction: transaction } as unknown as PrismaService,
    { warn: jest.fn() } as unknown as PinoLogger,
  );

  return { repository, record, transaction, service };
}

function stored(overrides: Partial<SeasonChampionRecord> = {}): SeasonChampionRecord {
  return {
    headline: 'قهرمان فصل ۱۴۰۵',
    enabled: true,
    updatedAt: NOW,
    profile: profile(),
    ...overrides,
  };
}

describe('SeasonChampionService', () => {
  describe('the public card', () => {
    it('serves the chosen athlete with the facts the card prints', async () => {
      const x = build();
      x.repository.row = stored();

      await expect(x.service.publicChampion()).resolves.toEqual({
        athleteProfileId: uuid(1),
        displayName: 'علی رضایی',
        country: 'IR',
        headline: 'قهرمان فصل ۱۴۰۵',
        belt: 'مشکی',
        weightClass: 'middleweight',
        rank: 1,
        totalPoints: 420,
        medals: { gold: 2, silver: 1, bronze: 0 },
        photoUrl: `/public/photos/${uuid(9)}`,
        updatedAt: NOW.toISOString(),
      });
    });

    it('sends no photo path when the athlete has no approved photo', async () => {
      const x = build();
      x.repository.row = stored({ profile: profile({ photoId: null }) });

      await expect(x.service.publicChampion()).resolves.toMatchObject({ photoUrl: null });
    });

    it('hides the card while the switch is off', async () => {
      const x = build();
      x.repository.row = stored({ enabled: false });

      await expect(x.service.publicChampion()).resolves.toBeNull();
    });

    it('hides the card when the athlete is no longer approved', async () => {
      const x = build();
      x.repository.row = stored({ profile: profile({ reviewStatus: 'REJECTED' }) });

      await expect(x.service.publicChampion()).resolves.toBeNull();
    });

    it('answers null while no champion has been picked', async () => {
      const x = build();

      await expect(x.service.publicChampion()).resolves.toBeNull();
    });
  });

  describe('the panel view', () => {
    it('shows the row even while hidden, with the review state', async () => {
      const x = build();
      x.repository.row = stored({
        enabled: false,
        profile: profile({ reviewStatus: 'PENDING' }),
      });

      await expect(x.service.adminChampion()).resolves.toMatchObject({
        enabled: false,
        reviewStatus: 'PENDING',
        displayName: 'علی رضایی',
      });
    });

    it('answers null while nothing is stored', async () => {
      const x = build();

      await expect(x.service.adminChampion()).resolves.toBeNull();
    });
  });

  describe('the picker search', () => {
    it('returns approved profiles only, and matches every word', async () => {
      const x = build();
      x.repository.profiles = [
        profile({ athleteProfileId: uuid(1), legalFirstName: 'علی', legalLastName: 'رضایی' }),
        profile({ athleteProfileId: uuid(2), legalFirstName: 'علی', legalLastName: 'کریمی' }),
        profile({
          athleteProfileId: uuid(3),
          legalFirstName: 'علی',
          legalLastName: 'تأییدنشده',
          reviewStatus: 'DRAFT',
        }),
      ];

      const people = await x.service.searchAthletes('علی رضایی');

      expect(people.map((person) => person.athleteProfileId)).toEqual([uuid(1)]);
      expect(people[0]).toMatchObject({
        displayName: 'علی رضایی',
        photoUrl: `/public/photos/${uuid(9)}`,
      });
    });

    it('caps the answer at the picker limit', async () => {
      const x = build();
      x.repository.profiles = Array.from({ length: CHAMPION_SEARCH_LIMIT + 5 }, (_, index) =>
        profile({ athleteProfileId: uuid(index + 1) }),
      );

      await expect(x.service.searchAthletes(null)).resolves.toHaveLength(CHAMPION_SEARCH_LIMIT);
    });
  });

  describe('save', () => {
    it('stores the pick and records who made it', async () => {
      const x = build();
      x.repository.profiles = [profile()];

      const view = await x.service.save(
        { athleteProfileId: uuid(1), headline: 'قهرمان فصل ۱۴۰۵', enabled: true },
        ACTOR,
        CONTEXT,
      );

      expect(view).toMatchObject({
        athleteProfileId: uuid(1),
        enabled: true,
        reviewStatus: 'APPROVED',
      });
      expect(x.repository.lastWrite).toEqual({
        athleteProfileId: uuid(1),
        headline: 'قهرمان فصل ۱۴۰۵',
        enabled: true,
        updatedById: ACTOR.id,
      });
      expect(x.repository.lastTx).toBe(TX);
      expect(x.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: SEASON_CHAMPION_AUDIT_ACTIONS.SAVED,
          targetType: 'season-champion',
          targetId: 'season-champion',
          actorId: ACTOR.id,
          metadata: { athleteProfileId: uuid(1), enabled: true },
        }),
        TX,
      );
    });

    it('refuses an unknown athlete with 404 and writes nothing', async () => {
      const x = build();

      await expect(
        x.service.save(
          { athleteProfileId: uuid(7), headline: 'قهرمان', enabled: true },
          ACTOR,
          CONTEXT,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(x.repository.lastWrite).toBeNull();
      expect(x.record).not.toHaveBeenCalled();
    });

    it('refuses an athlete whose profile is not approved', async () => {
      const x = build();
      x.repository.profiles = [profile({ reviewStatus: 'PENDING' })];

      await expect(
        x.service.save(
          { athleteProfileId: uuid(1), headline: 'قهرمان', enabled: true },
          ACTOR,
          CONTEXT,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(x.repository.lastWrite).toBeNull();
    });

    it('answers 503 when the audit row cannot be written', async () => {
      const x = build({ auditFails: true });
      x.repository.profiles = [profile()];

      await expect(
        x.service.save(
          { athleteProfileId: uuid(1), headline: 'قهرمان', enabled: true },
          ACTOR,
          CONTEXT,
        ),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    });
  });

  describe('clear', () => {
    it('removes the card and records the removal', async () => {
      const x = build();
      x.repository.row = stored();

      await x.service.clear(ACTOR, CONTEXT);

      expect(x.repository.row).toBeNull();
      expect(x.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: SEASON_CHAMPION_AUDIT_ACTIONS.CLEARED }),
        TX,
      );
    });

    it('answers 404 when there is nothing to clear', async () => {
      const x = build();

      await expect(x.service.clear(ACTOR, CONTEXT)).rejects.toBeInstanceOf(NotFoundException);
      expect(x.record).not.toHaveBeenCalled();
    });
  });
});
