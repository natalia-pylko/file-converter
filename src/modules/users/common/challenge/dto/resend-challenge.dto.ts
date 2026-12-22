import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export const RESEND_CHALLENGE_FIELDS = ['challengeId'] as const;
export const CHALLENGE_ID_MESSAGE = 'challengeId must be a UUID';

/** Only the challenge: method and address stay as they were. */
export class ResendChallengeDto {
  @ApiProperty({ format: 'uuid', description: 'challengeId from the 202 or 503 answer' })
  @IsUUID(undefined, { message: CHALLENGE_ID_MESSAGE })
  challengeId: string;
}
