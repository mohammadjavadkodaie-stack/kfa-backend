import { Transform, type TransformFnParams } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  registerDecorator,
  ValidatorConstraint,
  type ValidationOptions,
  type ValidatorConstraintInterface,
} from 'class-validator';
import { ISO_ALPHA2_CODES } from '../countries';
import {
  ageInYears,
  MAX_AGE_YEARS,
  MIN_AGE_YEARS,
  parseBirthDate,
  SYSTEM_CLOCK,
  type Clock,
} from '../profile/athlete-age';
import {
  WEIGHT_CLASSES,
  type AthleteProfileInput,
  type Gender,
  type WeightClass,
} from '../profile/athlete-profile.repository';

/** Typed against the column enum, so the two cannot drift apart. */
const GENDERS: readonly Gender[] = ['FEMALE', 'MALE', 'OTHER', 'UNDISCLOSED'];

/** Trims before the length rules run, so whitespace is never a name. */
const trimmed = ({ value }: TransformFnParams): unknown =>
  typeof value === 'string' ? value.trim() : value;

/**
 * One birth date rule for both halves of the contract: the day has to exist and
 * the age that follows from it has to be plausible. A future date lands outside
 * the window on its own, so it needs no separate check.
 */
@ValidatorConstraint({ name: 'birthDate', async: false })
export class BirthDateConstraint implements ValidatorConstraintInterface {
  constructor(private readonly clock: Clock = SYSTEM_CLOCK) {}

  validate(value: unknown): boolean {
    const birth = parseBirthDate(value);

    if (birth === null) return false;

    const age = ageInYears(birth, this.clock());

    return age >= MIN_AGE_YEARS && age <= MAX_AGE_YEARS;
  }

  defaultMessage(): string {
    return `dateOfBirth must be a real date between ${MIN_AGE_YEARS} and ${MAX_AGE_YEARS} years ago`;
  }
}

export function IsBirthDate(options?: ValidationOptions): PropertyDecorator {
  return (target: object, propertyName: string | symbol): void => {
    registerDecorator({
      name: 'birthDate',
      target: target.constructor,
      propertyName: String(propertyName),
      options,
      validator: BirthDateConstraint,
    });
  };
}

/**
 * The caller's own profile, create or replace.
 *
 * There is no user id here on purpose: the owner is the verified principal, and
 * the strict global pipe rejects any key this class does not declare.
 */
export class AthleteProfileDto {
  @Transform(trimmed)
  @IsString()
  @Length(1, 100)
  legalFirstName!: string;

  @Transform(trimmed)
  @IsString()
  @Length(1, 100)
  legalLastName!: string;

  @IsBirthDate()
  dateOfBirth!: string;

  @IsIn(GENDERS)
  gender!: Gender;

  @IsIn(ISO_ALPHA2_CODES)
  nationality!: string;

  @IsIn(ISO_ALPHA2_CODES)
  countryOfResidence!: string;

  @Transform(trimmed)
  @IsString()
  @Length(1, 100)
  city!: string;

  // Omitted and null both mean "not given"; the repository stores NULL.
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @Length(1, 120)
  clubName?: string | null;

  /**
   * Stage 20: the teacher who vouches for a member under 18, and how to reach
   * them. Both are optional here because an adult never sends them; the
   * submission rule is what makes them required below the adult age.
   */
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @Length(2, 120)
  coachName?: string | null;

  /** Digits, spaces, dashes, parentheses and one leading plus - nothing else. */
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @Length(7, 32)
  @Matches(/^\+?[0-9 ()-]{7,32}$/u)
  coachPhone?: string | null;

  @IsOptional()
  @IsInt()
  @Min(20)
  @Max(300)
  weightKg?: number | null;

  @IsOptional()
  @IsInt()
  @Min(100)
  @Max(250)
  heightCm?: number | null;

  /**
   * Stage 22: the public resume. Every field is optional, so an account that
   * edits only its name keeps the facts it already filled - the client sends the
   * whole profile, and an omitted key is stored as "not given".
   */
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @Length(1, 30)
  belt?: string | null;

  @IsOptional()
  @IsIn(WEIGHT_CLASSES)
  weightClass?: WeightClass | null;

  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @Length(1, 160)
  bio?: string | null;

  /** Letters, digits, dots and underscores; no leading, trailing or doubled dot. */
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @Matches(/^(?!\.)(?!.*\.\.)[A-Za-z0-9._]{1,30}(?<!\.)$/u)
  instagramHandle?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(9_999)
  wins?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(9_999)
  losses?: number;
}

/** Written out instead of spread, so a stray key can never reach storage. */
export function toProfileInput(dto: AthleteProfileDto): AthleteProfileInput {
  return {
    legalFirstName: dto.legalFirstName,
    legalLastName: dto.legalLastName,
    dateOfBirth: dto.dateOfBirth,
    gender: dto.gender,
    nationality: dto.nationality,
    countryOfResidence: dto.countryOfResidence,
    city: dto.city,
    clubName: dto.clubName ?? null,
    coachName: dto.coachName ?? null,
    coachPhone: dto.coachPhone ?? null,
    weightKg: dto.weightKg ?? null,
    heightCm: dto.heightCm ?? null,
    belt: dto.belt ?? null,
    weightClass: dto.weightClass ?? null,
    bio: dto.bio ?? null,
    instagramHandle: dto.instagramHandle ?? null,
    wins: dto.wins ?? 0,
    losses: dto.losses ?? 0,
  };
}
