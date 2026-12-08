import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

/** Resend for login: the attempt from the 202 response (the method stays the attempt's own). */
export class LoginResendDto {
  @ApiProperty({ format: 'uuid', description: 'attemptId from the 202 response of login' })
  @IsUUID()
  attemptId: string;
}
