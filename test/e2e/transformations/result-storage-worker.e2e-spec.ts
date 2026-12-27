import { randomUUID } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { DataSource } from 'typeorm';

import { TransformationsEraser } from '@/modules/transformations/transformations.eraser';
import { ResultSaveRepository } from '@/modules/transformations/storage/result-save.repository';
import { ResultStorage } from '@/modules/transformations/storage/result-storage';
import { ResultStorageUnavailableError } from '@/modules/transformations/storage/result-storage-unavailable.error';
import { ResultStorageSettings } from '@/modules/transformations/storage/result-storage.settings';
import { ResultStorageWorker } from '@/modules/transformations/storage/result-storage.worker';

import { grant } from '../rbac/rbac-test-kit';
import { untilWaiting } from '../users/deletion/deletion-kit';
import { Actor, getAs, setStatus, signIn } from '../users/users-kit';
import {
  ConvertApp,
  convertForm,
  historyRows,
  postConvert,
  resetConvertWorld,
  startConvertApp,
} from './convert-kit';

const CSV = 'a,b\n1,2\n';
const DAY_MS = 24 * 60 * 60 * 1000;

// The timer is off in e2e: each test runs the worker itself with its own clock.
describe('background save of results (e2e)', () => {
  let world: ConvertApp;
  let app: ConvertApp['app'];
  let actor: Actor;
  let worker: ResultStorageWorker;
  let storage: ResultStorage;

  // Read from the folder: an object is asserted on the disk, not through the port.
  const objects = () => readdir(join(app.get(ResultStorageSettings).dir, 'objects'));
  const convertAndSave = async (): Promise<{ id: string; key: string; body: string }> => {
    const res = await postConvert(
      app,
      [...convertForm('csv', 'json', CSV), { name: 'save', value: 'true' }],
      actor,
    );
    expect(res.statusCode).toBe(200);
    const id = res.headers['x-transformation-id'] as string;
    const row = (await historyRows(app)).find((candidate) => candidate.id === id)!;
    return { id, key: row.stored_file_key!, body: res.body };
  };

  beforeAll(async () => {
    world = await startConvertApp();
    app = world.app;
    worker = app.get(ResultStorageWorker);
    storage = app.get(ResultStorage);
  });

  beforeEach(async () => {
    await resetConvertWorld(app);
    // `grant` replaces the actions: `convert` is listed again.
    await grant(app, 'user', 'transformations', ['convert', 'history']);
    actor = await signIn(app, 'converter@example.com');
    expect(actor.cookies.access_token).toEqual(expect.any(String));
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(() => world?.close());

  it('writes the object: available for the retention period, the copy is gone', async () => {
    const { key, body } = await convertAndSave();
    const now = new Date();

    await expect(worker.runOnce(now)).resolves.toEqual({ saved: 1, expired: 0 });

    const [row] = await app
      .get(DataSource)
      .query<
        object[]
      >('SELECT storage_status, stored_file_key, stored_file_until, storage_error_code FROM transformations');
    expect(row).toEqual({
      storage_status: 'available',
      stored_file_key: key,
      stored_file_until: new Date(now.getTime() + 90 * DAY_MS),
      storage_error_code: null,
    });
    const path = join(app.get(ResultStorageSettings).dir, 'objects', key);
    expect(await readFile(path, 'utf8')).toBe(body);
    expect(await world.stagedFiles()).not.toContain(key);
    const history = await getAs(app, '/api/transformations/history', actor);
    expect(history.json()).toMatchObject({
      items: [{ storageStatus: 'available', hasStoredFile: true }],
    });
  });

  it('one broken file does not hold back the rows behind it', async () => {
    const first = await convertAndSave();
    const second = await convertAndSave();
    jest.spyOn(storage, 'save').mockRejectedValueOnce(new ResultStorageUnavailableError('EACCES'));

    await expect(worker.runOnce(new Date())).resolves.toEqual({ saved: 1, expired: 0 });

    const statuses = new Map(
      (await historyRows(app)).map((row) => [row.id, row.storage_status] as const),
    );
    expect(statuses.get(first.id)).toBe('pending');
    expect(statuses.get(second.id)).toBe('available');
  });

  it('only a copy of a pending row is still needed', async () => {
    const saved = await convertAndSave();
    await worker.runOnce(new Date());
    const waiting = await convertAndSave();

    await expect(
      app.get(ResultSaveRepository).findPendingKeys([saved.key, waiting.key, randomUUID()]),
    ).resolves.toEqual(new Set([waiting.key]));
  });

  it('a repeat after a lost database update: available, one object', async () => {
    const { key, body } = await convertAndSave();
    const staged = join(app.get(ResultStorageSettings).dir, 'staging', key);
    const copy = await readFile(staged);
    await worker.runOnce(new Date());
    // As if the commit had failed: the row is pending again and the copy is still there.
    await app
      .get(DataSource)
      .query(`UPDATE transformations SET storage_status = 'pending', stored_file_until = NULL`);
    await writeFile(staged, copy);

    await expect(worker.runOnce(new Date())).resolves.toEqual({ saved: 1, expired: 0 });

    expect((await historyRows(app))[0]).toMatchObject({ storage_status: 'available' });
    expect((await objects()).filter((name) => name.startsWith(key))).toEqual([key]);
    expect(await readFile(join(app.get(ResultStorageSettings).dir, 'objects', key), 'utf8')).toBe(
      body,
    );
  });

  it('storage unavailable: stays pending with its copy, after 16 minutes it is an error', async () => {
    const { key } = await convertAndSave();
    jest.spyOn(storage, 'save').mockRejectedValue(new ResultStorageUnavailableError('EIO'));
    const now = new Date();

    await expect(worker.runOnce(now)).resolves.toEqual({ saved: 0, expired: 0 });

    expect((await historyRows(app))[0]).toMatchObject({
      storage_status: 'pending',
      stored_file_key: key,
      storage_error_code: null,
    });
    expect(await world.stagedFiles()).toContain(key);

    await worker.runOnce(new Date(now.getTime() + 16 * 60_000));

    expect((await historyRows(app))[0]).toMatchObject({
      storage_status: 'error',
      stored_file_key: null,
      storage_error_code: 'storage_timeout',
    });
    expect(await world.stagedFiles()).not.toContain(key);
  });

  it('two runs at once take every row once', async () => {
    const keys: string[] = [];
    for (let n = 0; n < 4; n += 1) keys.push((await convertAndSave()).key);
    // No write ends before two have started: runs that only take turns would hang here.
    const write = storage.save.bind(storage) as ResultStorage['save'];
    let release: () => void = () => undefined;
    const bothClaimed = new Promise<void>((resolve) => (release = resolve));
    const save = jest.spyOn(storage, 'save').mockImplementation(async (key, content, size) => {
      if (save.mock.calls.length === 2) release();
      await bothClaimed;
      return write(key, content, size);
    });

    const now = new Date();
    const [first, second] = await Promise.all([worker.runOnce(now), worker.runOnce(now)]);

    expect(first.saved + second.saved).toBe(4);
    expect(Math.min(first.saved, second.saved)).toBeGreaterThan(0);
    expect(save.mock.calls.map(([key]) => key).sort()).toEqual([...keys].sort());
    expect((await historyRows(app)).map((row) => row.storage_status)).toEqual(
      Array(4).fill('available'),
    );
  });

  const staged = (key: string) => join(app.get(ResultStorageSettings).dir, 'staging', key);

  it('an expired file: the object is gone, the history says so', async () => {
    const { key } = await convertAndSave();
    const now = new Date();
    await worker.runOnce(now);

    await expect(worker.runOnce(new Date(now.getTime() + 91 * DAY_MS))).resolves.toEqual({
      saved: 0,
      expired: 1,
    });

    expect(await objects()).not.toContain(key);
    expect((await historyRows(app))[0]).toMatchObject({
      storage_status: 'error',
      stored_file_key: null,
      storage_error_code: 'expired',
    });
    const history = await getAs(app, '/api/transformations/history', actor);
    expect(history.json()).toMatchObject({
      items: [{ storageStatus: 'error', hasStoredFile: false, fileExpiresAt: null }],
    });
  });

  it('a file within its term stays; storage unavailable keeps an expired row', async () => {
    const { key } = await convertAndSave();
    const now = new Date();
    await worker.runOnce(now);

    await expect(worker.runOnce(new Date(now.getTime() + 89 * DAY_MS))).resolves.toEqual({
      saved: 0,
      expired: 0,
    });
    jest.spyOn(storage, 'delete').mockRejectedValue(new ResultStorageUnavailableError('EIO'));
    await expect(worker.runOnce(new Date(now.getTime() + 91 * DAY_MS))).resolves.toEqual({
      saved: 0,
      expired: 0,
    });

    expect(await objects()).toContain(key);
    expect((await historyRows(app))[0]).toMatchObject({
      storage_status: 'available',
      stored_file_key: key,
    });
  });

  it('a stuck expired file does not hold back the next one', async () => {
    const stuck = await convertAndSave();
    const next = await convertAndSave();
    const now = new Date();
    await worker.runOnce(now);
    const remove = storage.delete.bind(storage) as ResultStorage['delete'];
    jest.spyOn(storage, 'delete').mockImplementation(async (name) => {
      if (name === stuck.key) throw new ResultStorageUnavailableError('EACCES');
      return remove(name);
    });

    await expect(worker.runOnce(new Date(now.getTime() + 91 * DAY_MS))).resolves.toEqual({
      saved: 0,
      expired: 1,
    });

    expect(await objects()).toContain(stuck.key);
    expect(await objects()).not.toContain(next.key);
  });

  it('deletion of the user: objects, staged copies and rows are gone', async () => {
    const written = await convertAndSave();
    await worker.runOnce(new Date());
    const waiting = await convertAndSave();
    const [{ user_id: userId }] = await historyRows(app);
    await setStatus(app, userId, 'deleting');

    await expect(app.get(TransformationsEraser).eraseUserData(userId, 'job')).resolves.toEqual({
      status: 'succeeded',
    });

    expect(await objects()).not.toContain(written.key);
    await expect(readFile(staged(waiting.key))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await historyRows(app)).toEqual([]);
  });

  it('deletion with one object failing: retryable failure, rows and copies stay', async () => {
    const written = await convertAndSave();
    await worker.runOnce(new Date());
    const waiting = await convertAndSave();
    const [{ user_id: userId }] = await historyRows(app);
    await setStatus(app, userId, 'deleting');
    const remove = storage.delete.bind(storage) as ResultStorage['delete'];
    jest.spyOn(storage, 'delete').mockImplementation(async (name) => {
      if (name === written.key) throw new ResultStorageUnavailableError('EIO');
      return remove(name);
    });

    await expect(app.get(TransformationsEraser).eraseUserData(userId, 'job')).resolves.toEqual({
      status: 'retryable_failure',
      code: 'storage_unavailable',
    });

    expect(await objects()).toContain(written.key);
    expect(await world.stagedFiles()).toContain(waiting.key);
    expect(await historyRows(app)).toHaveLength(2);
  });

  it('the eraser waits for the write in progress and deletes its object', async () => {
    const { key } = await convertAndSave();
    const [{ user_id: userId }] = await historyRows(app);
    const write = storage.save.bind(storage) as ResultStorage['save'];
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    let started: () => void = () => undefined;
    const writing = new Promise<void>((resolve) => (started = resolve));
    jest.spyOn(storage, 'save').mockImplementation(async (name, content, size) => {
      started();
      await held;
      return write(name, content, size);
    });
    const running = worker.runOnce(new Date());
    await writing;
    await setStatus(app, userId, 'deleting');

    const erasing = app.get(TransformationsEraser).eraseUserData(userId, 'job');
    try {
      await untilWaiting(app, 1);
    } finally {
      release();
    }

    await expect(running).resolves.toEqual({ saved: 1, expired: 0 });
    await expect(erasing).resolves.toEqual({ status: 'succeeded' });
    expect(await objects()).not.toContain(key);
    expect(await historyRows(app)).toEqual([]);
  });
});
