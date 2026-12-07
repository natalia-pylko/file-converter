import { ApiProperty, PickType } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

import { PASSWORD_MAX_LENGTH } from '@/modules/auth/password/password-policy.decorator';
import { RegisterDto } from '@/modules/auth/registration/dto/register.dto';

/** Email exactly as in register; the password is not checked against the policy, only bounded. */
export class LoginDto extends PickType(RegisterDto, ['email'] as const) {
  @ApiProperty({
    maxLength: PASSWORD_MAX_LENGTH,
    example: 'Secret123',
    description: 'Not trimmed or normalized.',
  })
  @IsString()
  @IsNotEmpty()
  // Same cap as registration: a longer one can never match and only costs argon2 time.
  @MaxLength(PASSWORD_MAX_LENGTH)
  password: string;
}
