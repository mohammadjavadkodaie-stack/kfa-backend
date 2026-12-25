import { ATHLETE_PHOTOS } from './athlete-photos.fixtures';
import { athleteProblems, photoServicesFromEnv } from './import-athlete';
import { KFA_ATHLETES, KFA_ATHLETE_PHOTOS } from './athlete-data.fixtures';

/**
 * The athlete fixture and the guard, without a database: the import itself is
 * covered by the e2e boot and by running the script; what must never regress is
 * that the profile the owner sent is well-formed and every picture travels with
 * it - one portrait and two posts.
 */

describe('athlete fixture', () => {
  it('carries Fereshteh Hassanzadeh with her portrait and two posts', () => {
    expect(KFA_ATHLETES).toHaveLength(1);

    const athlete = KFA_ATHLETES[0];

    if (athlete === undefined) throw new Error('fixture missing');

    expect(athleteProblems(athlete, KFA_ATHLETE_PHOTOS)).toEqual([]);
    expect(`${athlete.firstName} ${athlete.lastName}`).toBe('فرشته حسن زاده');
    expect(athlete.gender).toBe('FEMALE');
    expect(athlete.weightKg).toBe(48);

    const own = KFA_ATHLETE_PHOTOS.filter((photo) => photo.username === athlete.username);

    expect(own.filter((photo) => photo.role === 'main')).toHaveLength(1);
    expect(own.filter((photo) => photo.role === 'post')).toHaveLength(2);

    for (const photo of own) {
      const bytes = Buffer.from(ATHLETE_PHOTOS[photo.photoKey] ?? '', 'base64');
      // A real JPEG: the base64 starts with the magic bytes FF D8 FF.
      expect(bytes.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    }
  });

  it('medals, honours and the headline inside the panel limits', () => {
    const athlete = KFA_ATHLETES[0];

    if (athlete === undefined) throw new Error('fixture missing');

    expect(athlete.bio.length).toBeLessThanOrEqual(160);
    expect(athlete.results.filter((result) => result.placement === 1)).toHaveLength(3);
    expect(athlete.results.filter((result) => result.placement === 2)).toHaveLength(2);
    expect(athlete.results.filter((result) => result.placement === 3)).toHaveLength(2);
    expect(athlete.results.every((result) => result.points <= 1_000)).toBe(true);
    expect(athlete.highlights.length).toBeGreaterThanOrEqual(5);
    expect(athlete.highlights.every((line) => line.text.length <= 200)).toBe(true);
  });
});

describe('athlete guard', () => {
  const [first] = KFA_ATHLETES;

  if (first === undefined) throw new Error('fixture missing');

  it('refuses an athlete without a name, a day or a valid weight class', () => {
    expect(athleteProblems({ ...first, firstName: '  ' }, KFA_ATHLETE_PHOTOS)).toContain(
      'first name',
    );
    expect(athleteProblems({ ...first, dateOfBirth: '2002-02-30' }, KFA_ATHLETE_PHOTOS)).toContain(
      'date of birth',
    );
    expect(
      athleteProblems({ ...first, weightClass: 'flyweight' as typeof first.weightClass }, []),
    ).toContain('weight class');
    expect(athleteProblems({ ...first, nationality: 'ir' }, [])).toContain('nationality');
  });

  it('refuses markup, control characters and an oversized headline', () => {
    expect(athleteProblems({ ...first, lastName: '<b>name</b>' }, [])).toContain('last name');
    expect(athleteProblems({ ...first, bio: 'line\nbreak' }, [])).toContain('bio');
    expect(athleteProblems({ ...first, bio: 'x'.repeat(161) }, [])).toContain('bio');
    expect(athleteProblems({ ...first, highlights: [{ text: 'bell\u0007here' }] }, [])).toContain(
      'highlight 0',
    );
  });

  it('refuses a result outside the points window or with a duplicate event', () => {
    const [result] = first.results;

    if (result === undefined) throw new Error('fixture missing');

    expect(athleteProblems({ ...first, results: [{ ...result, points: 1_001 }] }, [])).toContain(
      'result points',
    );
    expect(athleteProblems({ ...first, results: [result, result] }, [])).toContain(
      'duplicate result',
    );
  });

  it('refuses two main photos or a portrait without bytes', () => {
    const main = KFA_ATHLETE_PHOTOS.find((photo) => photo.role === 'main');

    if (main === undefined) throw new Error('fixture missing');

    expect(athleteProblems(first, [main, { ...main, photoKey: 'post-1' }])).toContain(
      'more than one main photo',
    );
    expect(athleteProblems(first, [{ ...main, photoKey: 'missing' }])).toContain('photo missing');
  });
});

describe('athlete photo services', () => {
  it('refuses to run without a key or a bucket instead of storing plaintext', () => {
    expect(() => photoServicesFromEnv({})).toThrow(/DOCUMENT_MASTER_KEY/);
    expect(() => photoServicesFromEnv({ DOCUMENT_MASTER_KEY: 'a2V5' })).toThrow(/S3_ENDPOINT/);
  });
});
