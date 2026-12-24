import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

import type { StoredFileRow } from './download.types';

@Injectable()
export class DownloadRepository {
  constructor(private readonly dataSource: DataSource) {}

  /** The owner is always part of the condition: another user's id finds nothing (IDOR). */
  async findStoredFile(userId: string, itemId: string): Promise<StoredFileRow | null> {
    const rows = await this.dataSource.query<StoredFileRow[]>(
      `SELECT status, storage_status AS "storageStatus", stored_file_key AS "key",
         stored_file_until AS "fileUntil", type, target_format AS "targetFormat",
         output_size AS "outputSize"
       FROM transformations WHERE id = $1 AND user_id = $2`,
      [itemId, userId],
    );
    return rows[0] ?? null;
  }
}
