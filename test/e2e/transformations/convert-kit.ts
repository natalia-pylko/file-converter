import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { ImageTransformationsSettings } from '@/modules/transformations/image/image-transformations.settings';
import { ResultStorageSettings } from '@/modules/transformations/storage/result-storage.settings';
import { TextTransformationsSettings } from '@/modules/transformations/text/text-transformations.settings';
import { TransformationsSettings } from '@/modules/transformations/transformations.settings';

import { createTestApp, type ProviderOverride } from '../../support/create-test-app';
import { truncateTables } from '../../support/db-utils';
import { query } from '../auth/registration/registration-test-kit';
import { grant, resetRbac } from '../rbac/rbac-test-kit';
import { BOUNDARY, formBody, FormPart } from '../users/photo/photo-kit';
import { Actor } from '../users/users-kit';

const MIB = 1024 * 1024;

/** Settings without `readonly`: only tests change them, also on a running app. */
type Mutable<T> = { -readonly [K in keyof T]: T[K] };

export interface ConvertApp {
  app: NestFastifyApplication;
  settings: Mutable<TransformationsSettings>;
  /** Files left in the temporary folder. */
  tempFiles(): Promise<string[]>;
  /** Copies waiting for the background write. */
  stagedFiles(): Promise<string[]>;
  readStaged(key: string): Promise<Buffer>;
  close(): Promise<void>;
}

/** A real app with its own temporary folder and small input limits. */
export async function startConvertApp(
  overrides: ProviderOverride[] = [],
  storageDriver: ResultStorageSettings['driver'] = 'local',
): Promise<ConvertApp> {
  const root = await mkdtemp(join(tmpdir(), 'e2e-convert-'));
  const settings = {
    tempDir: join(root, 'tmp'),
    timeoutMs: 30_000,
    maxOutputBytes: 50 * MIB,
    maxConcurrentPerUser: 2,
  };
  const text = {
    maxInputBytes: { csv: 4 * MIB, json: 1000, xml: 1000, yaml: 1000 },
    poolThreads: 1,
    poolQueue: 1,
    workerMemoryMb: 1024,
  };
  const image = {
    maxInputBytes: { png: 64 * 1024, jpeg: 32 * 1024, svg: 16 * 1024 },
    processes: 1,
    queue: 1,
    workerFile: require.resolve('@/modules/transformations/image/process/image-conversion.worker'),
  };
  const storage = {
    driver: storageDriver,
    dir: join(root, 'storage'),
    createMarker: true,
    fileRetentionDays: 90,
    workerEnabled: false,
    workerIntervalMs: 5000,
  };
  const app = await createTestApp({
    overrides: [
      { provide: TransformationsSettings, useValue: settings },
      { provide: TextTransformationsSettings, useValue: text },
      { provide: ImageTransformationsSettings, useValue: image },
      { provide: ResultStorageSettings, useValue: storage },
      ...overrides,
    ],
  });
  return {
    app,
    settings,
    tempFiles: () => readdir(settings.tempDir),
    // The folder appears with the first copy.
    stagedFiles: () => readdir(join(storage.dir, 'staging')).catch(() => []),
    readStaged: (key) => readFile(join(storage.dir, 'staging', key)),
    close: async () => {
      await app.close();
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    },
  };
}

/** Empty users; the default role `user`, given at registration, may convert. */
export async function resetConvertWorld(app: NestFastifyApplication): Promise<void> {
  await truncateTables(app, 'email_confirmations', 'users');
  await resetRbac(app);
  await grant(app, 'user', 'transformations', ['convert']);
}

export const sourceFile = (source: string, text: string | Buffer): FormPart => ({
  name: 'file',
  value: text,
  filename: `private-name.${source}`,
  type: 'application/octet-stream',
});

export const convertForm = (source: string, target: string, text: string | Buffer): FormPart[] => [
  sourceFile(source, text),
  { name: 'targetFormat', value: target },
];

export const IMAGES_URL = '/api/images/convert';

const IMAGE_MIME: Readonly<Record<string, string>> = { jpg: 'image/jpeg', svg: 'image/svg+xml' };

/** `options` goes as it is: a test may send broken JSON. */
export const imageForm = (
  source: string,
  target: string,
  bytes: Buffer,
  options?: string,
): FormPart[] => [
  {
    name: 'file',
    value: bytes,
    filename: `private-name.${source}`,
    type: IMAGE_MIME[source] ?? `image/${source}`,
  },
  { name: 'targetFormat', value: target },
  ...(options === undefined ? [] : [{ name: 'options', value: options }]),
];

export const postConvert = (
  app: NestFastifyApplication,
  parts: FormPart[],
  actor?: Actor,
  headers: Record<string, string> = {},
  url = '/api/convert',
) =>
  app.inject({
    method: 'POST',
    url,
    cookies: actor?.cookies,
    headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}`, ...headers },
    payload: formBody(parts),
  });

export interface HistoryRow {
  id: string;
  user_id: string;
  type: string;
  source_format: string;
  target_format: string;
  status: string;
  input_size: number;
  output_size: number | null;
  duration_ms: number;
  error_code: string | null;
  storage_status: string;
  stored_file_key: string | null;
  storage_error_code: string | null;
}

export const historyRows = (app: NestFastifyApplication) =>
  query<HistoryRow>(app, 'SELECT * FROM transformations ORDER BY created_at, id');

/** Waits for a condition, not for a time; the Jest timeout ends it if it never comes. */
export async function until(condition: () => Promise<boolean>): Promise<void> {
  while (!(await condition())) await new Promise((resolve) => setTimeout(resolve, 10));
}
