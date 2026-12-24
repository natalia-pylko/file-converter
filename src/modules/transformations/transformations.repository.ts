import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { UserStatus } from '@/modules/users/user-status.enum';

import { TransformationStatus } from './transformation-status.enum';
import { Transformation } from './transformation.entity';
import type { NewTransformation } from './transformations.types';

@Injectable()
export class TransformationsRepository {
  constructor(
    @InjectRepository(Transformation) private readonly rows: Repository<Transformation>,
  ) {}

  /**
   * False: the user is not active any more and nothing is written. FOR SHARE closes the race with a
   * deletion: it waits for this row and then erases it, or this INSERT waits and sees the new status.
   */
  async record(row: NewTransformation): Promise<boolean> {
    const inserted = await this.rows.query<unknown[]>(
      `INSERT INTO "transformations"
         ("id", "user_id", "type", "source_format", "target_format", "status",
          "input_size", "output_size", "duration_ms", "error_code", "created_at", "completed_at",
          "storage_status", "stored_file_key", "storage_error_code")
       SELECT $2, u."id", $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $14, $15, $16
       FROM "users" u WHERE u."id" = $1 AND u."status" = $13 FOR SHARE
       RETURNING "id"`,
      [
        row.userId,
        row.id,
        row.type,
        row.sourceFormat,
        row.targetFormat,
        'outputSize' in row.result ? TransformationStatus.Success : TransformationStatus.Error,
        row.inputSize,
        'outputSize' in row.result ? row.result.outputSize : null,
        row.durationMs,
        'errorCode' in row.result ? row.result.errorCode : null,
        row.startedAt,
        row.completedAt,
        UserStatus.Active,
        row.storage.status,
        'key' in row.storage ? row.storage.key : null,
        'code' in row.storage ? row.storage.code : null,
      ],
    );
    return inserted.length > 0;
  }

  async deleteByUserId(userId: string): Promise<number> {
    return (await this.rows.delete({ userId })).affected ?? 0;
  }
}
