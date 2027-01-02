import { randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';

import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';
import { runInTransaction } from 'typeorm-transactional';

import { CreateTransformations1797971878368 } from '@/database/migrations/1797971878368-CreateTransformations';
import { AddTransformationsStorage1798141359526 } from '@/database/migrations/1798141359526-AddTransformationsStorage';
import { StorageStatus } from '@/modules/transformations/storage-status.enum';
import { TransformationType } from '@/modules/transformations/transformation-type.enum';
import {
  TRANSFORMATIONS_RESULT_CHECK,
  TRANSFORMATIONS_SIZES_CHECK,
  TRANSFORMATIONS_STORAGE_CHECK,
  TRANSFORMATIONS_STORAGE_SUCCESS_CHECK,
} from '@/modules/transformations/transformation.entity';
import { TransformationsEraser } from '@/modules/transformations/transformations.eraser';
import { TransformationsRepository } from '@/modules/transformations/transformations.repository';
import type { NewTransformation } from '@/modules/transformations/transformations.types';

import { createTestApp } from '../../support/create-test-app';
import { truncateTables } from '../../support/db-utils';
import { query } from '../auth/registration/registration-test-kit';
import { untilWaiting } from '../users/deletion/deletion-kit';
import { insertTarget, setStatus } from '../users/users-kit';

const STARTED = new Date('2026-06-01T12:00:00.000Z');
const COMPLETED = new Date('2026-06-01T12:00:01.500Z');

describe('transformations: history table, repository and eraser (e2e)', () => {
  let app: NestFastifyApplication;
  let repository: TransformationsRepository;
  let eraser: TransformationsEraser;
  let userId: string;

  const row = (overrides: Partial<NewTransformation> = {}): NewTransformation => ({
    id: randomUUID(),
    userId,
    type: TransformationType.File,
    sourceFormat: 'csv',
    targetFormat: 'json',
    inputSize: 10,
    startedAt: STARTED,
    completedAt: COMPLETED,
    durationMs: 1500,
    result: { outputSize: 20 },
    storage: { status: StorageStatus.NotRequested },
    ...overrides,
  });
  const owners = async () =>
    (await query<{ user_id: string }>(app, 'SELECT user_id FROM transformations')).map(
      (r) => r.user_id,
    );

  beforeAll(async () => {
    app = await createTestApp();
    repository = app.get(TransformationsRepository);
    eraser = app.get(TransformationsEraser);
  });

  beforeEach(async () => {
    await truncateTables(app, 'users');
    userId = await insertTarget(app, 'owner@example.com');
  });

  afterAll(() => app?.close());

  describe('schema', () => {
    const insert = (columns: Record<string, unknown>) => {
      const all: Record<string, unknown> = {
        id: randomUUID(),
        user_id: userId,
        type: 'file',
        source_format: 'csv',
        target_format: 'json',
        status: 'success',
        input_size: 1,
        output_size: 1,
        duration_ms: 1,
        error_code: null,
        created_at: STARTED,
        completed_at: COMPLETED,
        ...columns,
      };
      const keys = Object.keys(all);
      const placeholders = keys.map((_, i) => `$${i + 1}`).join(', ');
      return query(
        app,
        `INSERT INTO transformations (${keys.join(', ')}) VALUES (${placeholders})`,
        Object.values(all),
      );
    };

    it('has the course index (user_id, created_at, id)', async () => {
      const rows = await query<{ indexdef: string }>(
        app,
        `SELECT indexdef FROM pg_indexes WHERE indexname = 'idx_transformations_user_id_created_at_id'`,
      );
      expect(rows).toEqual([
        {
          indexdef:
            'CREATE INDEX idx_transformations_user_id_created_at_id ON public.transformations USING btree (user_id, created_at, id)',
        },
      ]);
    });

    it.each([
      ['success without a size', { output_size: null }],
      ['success with an error code', { error_code: 'invalid_syntax' }],
      ['error without a code', { status: 'error', output_size: null }],
      ['error with a size', { status: 'error', error_code: 'invalid_syntax' }],
    ])('rejects %s', async (_case, columns) => {
      await expect(insert(columns)).rejects.toMatchObject({
        driverError: { code: '23514', constraint: TRANSFORMATIONS_RESULT_CHECK },
      });
    });

    it.each(['input_size', 'output_size', 'duration_ms'])('rejects a negative %s', async (key) => {
      await expect(insert({ [key]: -1 })).rejects.toMatchObject({
        driverError: { code: '23514', constraint: TRANSFORMATIONS_SIZES_CHECK },
      });
    });

    it('a new row is not_requested and has no storage data', async () => {
      await insert({});

      expect(
        await query(
          app,
          'SELECT storage_status, stored_file_key, stored_file_until, storage_error_code FROM transformations',
        ),
      ).toEqual([
        {
          storage_status: 'not_requested',
          stored_file_key: null,
          stored_file_until: null,
          storage_error_code: null,
        },
      ]);
    });

    it.each([
      ['pending', { stored_file_key: 'key' }],
      ['available', { stored_file_key: 'key', stored_file_until: COMPLETED }],
      ['error', { storage_error_code: 'storage_unavailable' }],
    ])('accepts a complete %s row', async (status, columns) => {
      await expect(insert({ storage_status: status, ...columns })).resolves.toBeDefined();
    });

    it.each([
      ['not_requested with a key', { stored_file_key: 'key' }],
      ['pending without a key', { storage_status: 'pending' }],
      ['available without until', { storage_status: 'available', stored_file_key: 'key' }],
      ['error without a code', { storage_status: 'error' }],
      [
        'pending with until',
        { storage_status: 'pending', stored_file_key: 'key', stored_file_until: COMPLETED },
      ],
      [
        'available with an error code',
        {
          storage_status: 'available',
          stored_file_key: 'key',
          stored_file_until: COMPLETED,
          storage_error_code: 'storage_unavailable',
        },
      ],
      [
        'error with a key',
        {
          storage_status: 'error',
          storage_error_code: 'storage_unavailable',
          stored_file_key: 'key',
        },
      ],
    ])('rejects %s', async (_case, columns) => {
      await expect(insert(columns)).rejects.toMatchObject({
        driverError: { code: '23514', constraint: TRANSFORMATIONS_STORAGE_CHECK },
      });
    });

    it('rejects a stored file for a failed conversion', async () => {
      const failed = { status: 'error', output_size: null, error_code: 'invalid_syntax' };

      await expect(
        insert({ ...failed, storage_status: 'pending', stored_file_key: 'key' }),
      ).rejects.toMatchObject({
        driverError: { code: '23514', constraint: TRANSFORMATIONS_STORAGE_SUCCESS_CHECK },
      });
    });

    it('ON DELETE CASCADE: the history goes with the user row', async () => {
      await insert({});

      await query(app, 'DELETE FROM users WHERE id = $1', [userId]);

      expect(await owners()).toEqual([]);
    });

    it('the migration goes down and up again', async () => {
      const runner = app.get(DataSource).createQueryRunner();
      const exists = async () => {
        const [found] = (await runner.query(
          `SELECT to_regclass('public.transformations') IS NOT NULL AS "exists"`,
        )) as { exists: boolean }[];
        return found.exists;
      };
      const migration = new CreateTransformations1797971878368();
      await runner.startTransaction();
      try {
        await migration.down(runner);
        expect(await exists()).toBe(false);
        await migration.up(runner);
        expect(await exists()).toBe(true);
      } finally {
        await runner.rollbackTransaction();
        await runner.release();
      }
    });

    it('the storage migration goes down and up again', async () => {
      const runner = app.get(DataSource).createQueryRunner();
      const exists = async () => {
        const [found] = (await runner.query(
          `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'transformations' AND column_name = 'storage_status') AS "column", to_regtype('public.transformation_storage_status') IS NOT NULL AS "type"`,
        )) as { column: boolean; type: boolean }[];
        return found;
      };
      const migration = new AddTransformationsStorage1798141359526();
      await runner.startTransaction();
      try {
        await migration.down(runner);
        expect(await exists()).toEqual({ column: false, type: false });
        await migration.up(runner);
        expect(await exists()).toEqual({ column: true, type: true });
      } finally {
        await runner.rollbackTransaction();
        await runner.release();
      }
    });
  });

  describe('record', () => {
    it('stores a success with every field', async () => {
      const success = row();

      await expect(repository.record(success)).resolves.toBe(true);

      expect(await query(app, 'SELECT * FROM transformations')).toEqual([
        {
          id: success.id,
          user_id: userId,
          type: 'file',
          source_format: 'csv',
          target_format: 'json',
          status: 'success',
          input_size: 10,
          output_size: 20,
          duration_ms: 1500,
          error_code: null,
          created_at: STARTED,
          completed_at: COMPLETED,
          storage_status: 'not_requested',
          stored_file_key: null,
          stored_file_until: null,
          storage_error_code: null,
        },
      ]);
    });

    it('stores an error with its code and no size', async () => {
      const failed = row({ result: { errorCode: 'timeout' } });

      await expect(repository.record(failed)).resolves.toBe(true);

      const rows = await query(app, 'SELECT status, output_size, error_code FROM transformations');
      expect(rows).toEqual([{ status: 'error', output_size: null, error_code: 'timeout' }]);
    });

    it.each(['pending', 'blocked', 'deleting', 'deleted'])(
      'a %s user → false and no row',
      async (status) => {
        await setStatus(app, userId, status);

        await expect(repository.record(row())).resolves.toBe(false);
        expect(await owners()).toEqual([]);
      },
    );
  });

  describe('race with a deletion', () => {
    it('the deletion is first: the record waits, then writes nothing', async () => {
      const deletion = app.get(DataSource).createQueryRunner();
      await deletion.startTransaction();
      let recording: Promise<boolean>;
      try {
        await deletion.query(`UPDATE users SET status = 'deleting' WHERE id = $1`, [userId]);
        recording = repository.record(row());
        recording.catch(() => undefined);
        await untilWaiting(app, 1);
      } finally {
        await deletion.commitTransaction();
        await deletion.release();
      }

      await expect(recording).resolves.toBe(false);
      expect(await owners()).toEqual([]);
    });

    it('the record is first: the deletion waits for it, then the eraser removes the row', async () => {
      const signals = new EventEmitter();
      const held = once(signals, 'commit');
      const written = once(signals, 'written');
      const recording = runInTransaction(async () => {
        const saved = await repository.record(row());
        signals.emit('written');
        await held;
        return saved;
      });
      let deletion: Promise<unknown>;
      try {
        await Promise.race([written, recording]);
        deletion = setStatus(app, userId, 'deleting');
        deletion.catch(() => undefined);
        await untilWaiting(app, 1);
      } finally {
        signals.emit('commit');
      }

      await expect(recording).resolves.toBe(true);
      await deletion;
      await expect(eraser.eraseUserData(userId, 'job')).resolves.toEqual({ status: 'succeeded' });
      expect(await owners()).toEqual([]);
    });
  });

  describe('eraser', () => {
    it('removes only the rows of the deleted user; a repeat succeeds', async () => {
      const otherId = await insertTarget(app, 'other@example.com');
      await repository.record(row());
      await repository.record(row({ result: { errorCode: 'invalid_syntax' } }));
      await repository.record(row({ userId: otherId }));
      await setStatus(app, userId, 'deleting');

      await expect(eraser.eraseUserData(userId, 'job')).resolves.toEqual({ status: 'succeeded' });
      expect(await owners()).toEqual([otherId]);
      await expect(eraser.eraseUserData(userId, 'job')).resolves.toEqual({ status: 'succeeded' });
    });

    it('an active user → permanent failure, the history stays', async () => {
      await repository.record(row());

      await expect(eraser.eraseUserData(userId, 'job')).resolves.toEqual({
        status: 'permanent_failure',
        code: 'user_not_deleting',
      });
      expect(await owners()).toEqual([userId]);
    });
  });
});
