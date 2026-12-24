import { StorageStatus } from '../storage-status.enum';
import type { ResultStaging } from './result-staging';
import type { ResultStorage } from './result-storage';
import { ResultStorageUnavailableError } from './result-storage-unavailable.error';
import type { StoredRow } from './result-storage.types';

/**
 * Deletes the objects of rows about to be deleted; returns the keys that are cleared. A row whose
 * key is missing from the result must stay.
 */
export async function deleteStoredFiles(
  storage: ResultStorage,
  rows: readonly StoredRow[],
): Promise<Set<string>> {
  const cleared = new Set<string>();
  for (const { key } of rows) {
    if (key === null) continue;
    try {
      // `not_found` is a success too; a `pending` row may already have its object.
      await storage.delete(key);
      cleared.add(key);
    } catch (error) {
      if (!(error instanceof ResultStorageUnavailableError)) throw error;
    }
  }
  return cleared;
}

/** Only for rows that are really going: a `pending` row that stays needs its copy. */
export async function removeStagedCopies(
  staging: ResultStaging,
  rows: readonly StoredRow[],
): Promise<void> {
  for (const { key, storageStatus } of rows) {
    if (key !== null && storageStatus === StorageStatus.Pending) await staging.remove(key);
  }
}
