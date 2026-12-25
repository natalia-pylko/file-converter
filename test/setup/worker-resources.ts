import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { TEST_DB_TEMPLATE } from './test-db';

// Redis has DBs 0–15; 0 is dev data, so one worker per DB 1–15.
const MAX_WORKERS = 15;

/** What one Jest worker owns alone, so parallel e2e files never share state. */
export interface WorkerResources {
  database: string;
  redisDb: number;
  tempDir: string;
  storageDir: string;
}

/** `workerId` is JEST_WORKER_ID: 1..maxWorkers, '1' when running in band. */
export function workerResources(workerId: string | number = 1): WorkerResources {
  const id = Number(workerId);
  if (!Number.isInteger(id) || id < 1 || id > MAX_WORKERS) {
    throw new Error(`e2e worker id must be 1..${MAX_WORKERS}, got ${workerId}`);
  }
  return {
    database: `${TEST_DB_TEMPLATE}_${id}`,
    redisDb: id,
    // Outside the project: a dev server cleans and uses ./storage/tmp.
    tempDir: join(tmpdir(), `file-converter-e2e-${id}`),
    storageDir: join(tmpdir(), `file-converter-e2e-storage-${id}`),
  };
}
