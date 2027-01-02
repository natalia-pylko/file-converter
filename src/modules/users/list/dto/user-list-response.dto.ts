import { ApiProperty } from '@nestjs/swagger';

import { SafeProfileDto } from '../../common/safe-profile.dto';

export class UserListResponseDto {
  @ApiProperty({ type: [SafeProfileDto], description: 'From 0 to `limit` users' })
  items: SafeProfileDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Send it as `cursor` with the same other parameters. null: the list is over',
  })
  nextCursor: string | null;
}
