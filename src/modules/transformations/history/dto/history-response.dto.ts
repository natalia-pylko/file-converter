import { ApiProperty } from '@nestjs/swagger';

import { HistoryItemDto } from './history-item.dto';

export class HistoryResponseDto {
  @ApiProperty({
    type: [HistoryItemDto],
    description: 'From 0 to `limit` operations, newest first',
  })
  items: HistoryItemDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Send it as `cursor` with the same other parameters. null: the history is over',
  })
  nextCursor: string | null;
}
