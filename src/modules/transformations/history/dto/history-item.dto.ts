import { ApiProperty } from '@nestjs/swagger';

import { TransformationStatus } from '../../transformation-status.enum';
import { TransformationType } from '../../transformation-type.enum';
import { STORAGE_STATUSES } from '../history.constants';
import type { StorageStatus } from '../history.types';

export class HistoryItemDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: TransformationType, enumName: 'TransformationType' })
  type: TransformationType;

  @ApiProperty({ example: 'csv' })
  sourceFormat: string;

  @ApiProperty({ example: 'json' })
  targetFormat: string;

  @ApiProperty({ enum: TransformationStatus, enumName: 'TransformationStatus' })
  status: TransformationStatus;

  @ApiProperty({ type: 'integer', description: 'Bytes' })
  inputSize: number;

  @ApiProperty({
    type: 'integer',
    nullable: true,
    description: 'Bytes; null: the conversion failed',
  })
  outputSize: number | null;

  @ApiProperty({ type: 'integer' })
  durationMs: number;

  @ApiProperty({ type: String, nullable: true, description: 'null: the conversion succeeded' })
  errorCode: string | null;

  @ApiProperty({ type: String, format: 'date-time', description: 'When the conversion started' })
  createdAt: string;

  @ApiProperty({ enum: STORAGE_STATUSES })
  storageStatus: StorageStatus;

  @ApiProperty({ type: Boolean })
  hasStoredFile: boolean;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  fileExpiresAt: string | null;
}
