import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';

import { Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { DownloadRepository } from '@/modules/transformations/history/download/download.repository';
import { DownloadSettings } from '@/modules/transformations/history/download/download.settings';
import { ResultStorageSettings } from '@/modules/transformations/storage/result-storage.settings';
import { ResultStorageWorker } from '@/modules/transformations/storage/result-storage.worker';

import { grant } from '../rbac/rbac-test-kit';
import {
  Actor,
  getAs,
  PERMISSION_DENIED,
  signIn,
  unknownId,
  USER_NOT_FOUND,
} from '../users/users-kit';
import {
  ConvertApp,
  convertForm,
  historyRows,
  postConvert,
  resetConvertWorld,
  startConvertApp,
} from './convert-kit';

const OWNER = 'scn-download';
const AUDITOR = 'scn-download-any';
const CSV = 'a,b\n1,2\n';
const LIMIT = 60;
const FILE_NOT_FOUND = {
  statusCode: 404,
  error: 'Not Found',
  message: 'File not found',
  code: 'stored_file_not_found',
};
const ownUrl = (itemId: string) => `/api/transformations/history/${itemId}/download`;
const adminUrl = (userId: string, itemId: string) =>
  `/admin/users/${userId}/transformations/history/${itemId}/download`;

describe('download of stored results (e2e)', () => {
  let world: ConvertApp;
  let app: ConvertApp['app'];
  let actor: Actor;

  const convert = async (save = true): Promise<{ id: string; body: string }> => {
    const res = await postConvert(
      app,
      [...convertForm('csv', 'json', CSV), { name: 'save', value: String(save) }],
      actor,
    );
    expect(res.statusCode).toBe(200);
    return { id: res.headers['x-transformation-id'] as string, body: res.body };
  };
  const stored = async (): Promise<{ id: string; body: string }> => {
    const result = await convert();
    await app.get(ResultStorageWorker).runOnce(new Date());
    return result;
  };
  const auditor = () => signIn(app, 'auditor@example.com', [AUDITOR]);

  beforeAll(async () => {
    const settings: DownloadSettings = { windowMs: 60_000, limit: LIMIT };
    world = await startConvertApp([{ provide: DownloadSettings, useValue: settings }]);
    app = world.app;
  });

  beforeEach(async () => {
    await resetConvertWorld(app);
    await grant(app, OWNER, 'transformations', ['download']);
    await grant(app, AUDITOR, 'transformations', ['download_any']);
    actor = await signIn(app, 'owner@example.com', [OWNER]);
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(() => world?.close());

  it('downloads the stored result: the same bytes as attachment', async () => {
    const { id, body } = await stored();

    const res = await getAs(app, ownUrl(id), actor);

    expect(res.statusCode).toBe(200);
    expect(res.body).toBe(body);
    expect(res.headers).toMatchObject({
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': 'attachment; filename="converted.json"',
      'content-length': String(Buffer.byteLength(body)),
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
    });
  });

  it("another user's item answers like a missing one", async () => {
    const { id } = await stored();
    const other = await signIn(app, 'other@example.com', [OWNER]);

    for (const itemId of [id, unknownId(), 'no-such-item']) {
      const res = await getAs(app, ownUrl(itemId), other);
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual(FILE_NOT_FOUND);
      expect(res.headers).not.toHaveProperty('content-disposition');
    }
  });

  it('403 without transformations@download, before anything is looked up', async () => {
    const { id } = await stored();
    const stranger = await signIn(app, 'stranger@example.com', [AUDITOR]);
    const find = jest.spyOn(app.get(DownloadRepository), 'findStoredFile');

    for (const itemId of [id, unknownId()]) {
      const res = await getAs(app, ownUrl(itemId), stranger);
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual(PERMISSION_DENIED);
    }
    expect(find).not.toHaveBeenCalled();
  });

  it('409 while the file is not written yet, 404 when saving was not requested', async () => {
    const pending = await convert();
    const unsaved = await convert(false);

    const res = await getAs(app, ownUrl(pending.id), actor);

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'file_not_ready' });
    expect((await getAs(app, ownUrl(unsaved.id), actor)).json()).toEqual(FILE_NOT_FOUND);
  });

  it('404 for an expired file the cleanup has not reached', async () => {
    const { id } = await stored();
    await app
      .get(DataSource)
      .query(`UPDATE transformations SET stored_file_until = now() - interval '1 second'`);

    const res = await getAs(app, ownUrl(id), actor);

    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual(FILE_NOT_FOUND);
  });

  it('503 and stored_object_missing when the object is gone, without the key', async () => {
    const { id } = await stored();
    const key = (await historyRows(app))[0].stored_file_key!;
    await rm(join(app.get(ResultStorageSettings).dir, 'objects', key));
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    const res = await getAs(app, ownUrl(id), actor);

    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ code: 'stored_file_unavailable' });
    expect(res.headers).not.toHaveProperty('content-disposition');
    expect(logged).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'stored_object_missing',
        actorUserId: actor.id,
        transformationId: id,
      }),
    );
    expect(JSON.stringify(logged.mock.calls)).not.toContain(key);
  });

  it('401 without a session on both routes', async () => {
    for (const url of [ownUrl(randomUUID()), adminUrl(actor.id, randomUUID())]) {
      expect((await getAs(app, url)).statusCode).toBe(401);
    }
  });

  it('403 without download_any, also for a user that does not exist', async () => {
    const { id } = await stored();
    const find = jest.spyOn(app.get(DownloadRepository), 'findStoredFile');

    for (const userId of [actor.id, unknownId(), 'no-such-user']) {
      const res = await getAs(app, adminUrl(userId, id), actor);
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual(PERMISSION_DENIED);
    }
    expect(find).not.toHaveBeenCalled();
  });

  it('with download_any: the file of that user only', async () => {
    const { id, body } = await stored();
    const admin = await auditor();

    const found = await getAs(app, adminUrl(actor.id, id), admin);
    expect(found.statusCode).toBe(200);
    expect(found.body).toBe(body);

    // The item is real, but not of the user in the path.
    const foreign = await getAs(app, adminUrl(admin.id, id), admin);
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json()).toEqual(FILE_NOT_FOUND);

    for (const userId of [unknownId(), 'no-such-user']) {
      const res = await getAs(app, adminUrl(userId, id), admin);
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual(USER_NOT_FOUND);
    }
  });

  it('429 on the request over the limit of one user', async () => {
    const itemId = unknownId();
    for (let i = 0; i < LIMIT; i += 1) {
      expect((await getAs(app, ownUrl(itemId), actor)).statusCode).toBe(404);
    }

    const res = await getAs(app, ownUrl(itemId), actor);

    expect(res.statusCode).toBe(429);
    expect(res.json()).toMatchObject({ code: 'too_many_downloads' });
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });
});
