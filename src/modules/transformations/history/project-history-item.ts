import type { HistoryItemDto } from './dto/history-item.dto';
import type { HistoryRow } from './history.types';

/** Field by field: a new column never reaches the response by itself. */
export function projectHistoryItem(row: HistoryRow): HistoryItemDto {
  return {
    id: row.id,
    type: row.type,
    sourceFormat: row.sourceFormat,
    targetFormat: row.targetFormat,
    status: row.status,
    inputSize: row.inputSize,
    outputSize: row.outputSize,
    durationMs: row.durationMs,
    errorCode: row.errorCode,
    createdAt: row.createdAt.toISOString(),
    // Constant until results can be stored (12b).
    storageStatus: 'not_requested',
    hasStoredFile: false,
    fileExpiresAt: null,
  };
}
