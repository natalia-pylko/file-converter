import { ApiProperty } from '@nestjs/swagger';

import type { DeletionStatusView } from '../deletion.types';
import { DeletionJobStatus } from '../job/deletion-job-status.enum';

export class DeletionStatusDto implements DeletionStatusView {
  @ApiProperty({ pattern: '^[0-9a-f]{32}$', description: 'The job id' })
  jobId: string;

  @ApiProperty({ enum: DeletionJobStatus, enumName: 'DeletionJobStatus' })
  status: DeletionJobStatus;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: Date;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'Set only when `status` is `succeeded`, otherwise null',
  })
  finishedAt: Date | null;
}
