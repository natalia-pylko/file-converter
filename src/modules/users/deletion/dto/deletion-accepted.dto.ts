import { ApiProperty } from '@nestjs/swagger';

import type { AcceptedDeletion } from '../deletion.types';
import { DeletionJobStatus } from '../job/deletion-job-status.enum';

export class DeletionAcceptedDto {
  @ApiProperty({ pattern: '^[0-9a-f]{32}$', description: 'The job id' })
  jobId: string;

  @ApiProperty({ enum: DeletionJobStatus, enumName: 'DeletionJobStatus' })
  status: DeletionJobStatus;

  @ApiProperty({ example: '/users/0b7c5d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e/deletion-status' })
  statusUrl: string;

  static of(userId: string, { jobId, status }: AcceptedDeletion): DeletionAcceptedDto {
    const dto = new DeletionAcceptedDto();
    dto.jobId = jobId;
    dto.status = status;
    dto.statusUrl = `/users/${userId}/deletion-status`;
    return dto;
  }
}
