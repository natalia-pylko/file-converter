import { PassThrough } from 'node:stream';

import { StreamableFile } from '@nestjs/common';
import { validateSync } from 'class-validator';
import type { FastifyReply } from 'fastify';

import { UserIdParamDto } from '@/core/validation/user-id-param.dto';
import { UserReadAccess } from './user-read.access';
import { UserViewController } from './user-view.controller';
import { UserViewService } from './user-view.service';

describe('UserViewController', () => {
  const calls: string[] = [];
  const access = { checkAccess: jest.fn() };
  const view = { getProfile: jest.fn(), openPhoto: jest.fn() };
  const reply = { header: jest.fn() };
  const controller = new UserViewController(
    access as unknown as UserReadAccess,
    view as unknown as UserViewService,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    calls.length = 0;
    access.checkAccess.mockImplementation(() => {
      calls.push('access');
      return Promise.resolve('foreign');
    });
    view.getProfile.mockImplementation(() => {
      calls.push('lookup');
      return Promise.resolve({ id: 'u2' });
    });
    view.openPhoto.mockImplementation(() => {
      calls.push('lookup');
      return Promise.resolve(new PassThrough());
    });
  });

  it('profile: access first, then the lookup with the kind access decided', async () => {
    await expect(controller.getProfile('u1', { userId: 'u2' })).resolves.toEqual({ id: 'u2' });

    expect(calls).toEqual(['access', 'lookup']);
    expect(access.checkAccess).toHaveBeenCalledWith('u1', 'u2', 'UserViewController.getProfile');
    expect(view.getProfile).toHaveBeenCalledWith('u2', {
      actorUserId: 'u1',
      operation: 'UserViewController.getProfile',
      kind: 'foreign',
    });
  });

  it('profile: a refused access never reaches the lookup', async () => {
    access.checkAccess.mockRejectedValue(new Error('403'));

    await expect(controller.getProfile('u1', { userId: 'u2' })).rejects.toThrow('403');
    expect(view.getProfile).not.toHaveBeenCalled();
  });

  it('photo: access, lookup, then the image headers', async () => {
    const result = await controller.getPhoto(
      'u1',
      { userId: 'u2' },
      reply as unknown as FastifyReply,
    );

    expect(calls).toEqual(['access', 'lookup']);
    expect(result).toBeInstanceOf(StreamableFile);
    expect(result.getHeaders().type).toBe('image/webp');
    expect(reply.header).toHaveBeenCalledWith('X-Content-Type-Options', 'nosniff');
    expect(reply.header).toHaveBeenCalledWith('Cache-Control', 'private, max-age=300');
  });

  it('photo: an error answer carries no image headers', async () => {
    view.openPhoto.mockRejectedValue(new Error('404'));

    await expect(
      controller.getPhoto('u1', { userId: 'u2' }, reply as unknown as FastifyReply),
    ).rejects.toThrow('404');
    expect(reply.header).not.toHaveBeenCalled();
  });

  it('photo: a refused access never reaches the storage lookup', async () => {
    access.checkAccess.mockRejectedValue(new Error('429'));

    await expect(
      controller.getPhoto('u1', { userId: 'u2' }, reply as unknown as FastifyReply),
    ).rejects.toThrow('429');
    expect(view.openPhoto).not.toHaveBeenCalled();
  });
});

describe('UserIdParamDto', () => {
  const errorsOf = (userId: string) =>
    validateSync(Object.assign(new UserIdParamDto(), { userId })).length;

  it.each(['a', 'user_01-X', '0b9f6c1e-3d2a-4f5b-8c7d-1e2f3a4b5c6d', 'x'.repeat(128)])(
    'accepts %j',
    (id) => expect(errorsOf(id)).toBe(0),
  );

  it.each(['', ' ', 'a b', 'a/b', '../x', 'a.b', 'ключ', 'x'.repeat(129), "1'; DROP"])(
    'rejects %j',
    (id) => expect(errorsOf(id)).toBeGreaterThan(0),
  );
});
