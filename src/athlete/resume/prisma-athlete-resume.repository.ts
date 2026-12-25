import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../database/prisma.service';
import type { WeightClass } from '../profile/athlete-profile.repository';
import type {
  AthleteResumeRepository,
  ResumeHighlight,
  ResumeRecord,
  ResumeResult,
} from './athlete-resume.repository';

/**
 * The Prisma read behind the public resume.
 *
 * Two queries run together: the profile with its ranking, its approved photo
 * count and its results, and the two follow counts (a follower list and a
 * following list are different columns, so one filtered count cannot answer
 * both). Nothing is cached here; the controller sets the public lifetime.
 */
@Injectable()
export class PrismaAthleteResumeRepository implements AthleteResumeRepository {
  constructor(private readonly prisma: PrismaService) {}

  async read(athleteProfileId: string): Promise<ResumeRecord | null> {
    const row = await this.prisma.athleteProfile.findUnique({
      where: { id: athleteProfileId },
      select: {
        id: true,
        userId: true,
        legalFirstName: true,
        legalLastName: true,
        nationality: true,
        belt: true,
        weightClass: true,
        bio: true,
        instagramHandle: true,
        wins: true,
        losses: true,
        reviewStatus: true,
        updatedAt: true,
        ranking: { select: { rank: true, totalPoints: true } },
        // Stage 31: the main photo is the portrait, so the post count and the
        // photos page only hold the other approved photos.
        photos: {
          where: { status: 'APPROVED', isMain: true },
          take: 1,
          select: { id: true },
        },
        highlights: {
          orderBy: [{ position: 'asc' }, { id: 'asc' }],
          select: { id: true, text: true },
        },
        _count: { select: { photos: { where: { status: 'APPROVED', isMain: false } } } },
        competitionResults: {
          select: {
            id: true,
            eventName: true,
            eventDate: true,
            points: true,
            placement: true,
            weightClass: true,
          },
          orderBy: [{ eventDate: 'desc' }, { eventName: 'asc' }],
        },
      },
    });

    if (row === null) return null;

    const [followers, following] = await Promise.all([
      this.prisma.athleteFollow.count({ where: { followedProfileId: row.id } }),
      this.prisma.athleteFollow.count({ where: { followerUserId: row.userId } }),
    ]);

    const results: ResumeResult[] = row.competitionResults.map((result) => ({
      id: result.id,
      eventName: result.eventName,
      eventDate: result.eventDate,
      points: result.points,
      placement: result.placement,
      weightClass: result.weightClass as WeightClass | null,
    }));

    const highlights: ResumeHighlight[] = row.highlights.map((line) => ({
      id: line.id,
      text: line.text,
    }));

    return {
      athleteProfileId: row.id,
      legalFirstName: row.legalFirstName,
      legalLastName: row.legalLastName,
      nationality: row.nationality,
      belt: row.belt,
      weightClass: row.weightClass as WeightClass | null,
      bio: row.bio,
      instagramHandle: row.instagramHandle,
      wins: row.wins,
      losses: row.losses,
      reviewStatus: row.reviewStatus,
      updatedAt: row.updatedAt,
      rank: row.ranking?.rank ?? null,
      totalPoints: row.ranking?.totalPoints ?? null,
      postCount: row._count.photos,
      photoId: row.photos[0]?.id ?? null,
      highlights,
      followerCount: followers,
      followingCount: following,
      results,
    };
  }
}
