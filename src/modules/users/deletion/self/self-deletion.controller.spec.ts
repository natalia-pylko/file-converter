import { BadRequestException } from '@nestjs/common';
import type { FastifyReply } from 'fastify';

import { InvalidSessionException } from '@/modules/auth/auth.exceptions';
import type { AuthCookies } from '@/modules/auth/tokens/auth-cookies';
import type { AuthorizationAudit } from '@/modules/authorization/authorization-audit';
import { OwnershipDeniedException } from '@/modules/authorization/authorization.exceptions';
import { OwnershipCheck } from '@/modules/authorization/ownership.check';

import { IdempotencyKeyConflictException } from '../deletion.exceptions';
import type { SelfDeletionChallengeService } from './self-deletion-challenge.service';
import { SelfDeletionController } from './self-deletion.controller';
import type { SelfDeletionService } from './self-deletion.service';

describe('SelfDeletionController.confirm', () => {
  const self = '0b7c5d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e';
  const other = '6f1c2a4e-9a57-4c39-8a43-0b7f3e1d2c55';
  const key = 'a'.repeat(32);
  const body = { challengeId: 'c1', code: '123456' };
  const reply = {} as FastifyReply;
  const receipt = { jobId: key, status: 'queued', statusUrl: `/users/${self}/deletion-status` };

  const deletion = { findJobByKey: jest.fn(), confirmDeletion: jest.fn() };
  const cookies = { clear: jest.fn() };
  const controller = new SelfDeletionController(
    new OwnershipCheck({ denied: jest.fn() } as unknown as AuthorizationAudit),
    {} as SelfDeletionChallengeService,
    deletion as unknown as SelfDeletionService,
    cookies as unknown as AuthCookies,
  );
  const confirm = async (actor: string | undefined, header: unknown = key) =>
    controller.confirm(actor, { userId: self }, header, body, reply);

  beforeEach(() => {
    jest.resetAllMocks();
    deletion.findJobByKey.mockResolvedValue(null);
    deletion.confirmDeletion.mockResolvedValue({ jobId: key, status: 'queued' });
  });

  it('own session, new key: confirms and expires the cookies', async () => {
    await expect(confirm(self)).resolves.toEqual(receipt);

    expect(deletion.confirmDeletion).toHaveBeenCalledWith(self, key, body);
    expect(cookies.clear).toHaveBeenCalledWith(reply);
  });

  it.each([[undefined], ['A'.repeat(32)], [`${key}, ${key}`]])(
    'key %j: 400 before any lookup',
    async (header) => {
      // An explicit call: a default parameter would replace undefined.
      await expect(controller.confirm(self, { userId: self }, header, body, reply)).rejects.toThrow(
        BadRequestException,
      );

      expect(deletion.findJobByKey).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['no session', undefined],
    ['own session', self],
  ])(
    'a known key, %s: the existing job without confirming, cookies expired',
    async (_case, actor) => {
      deletion.findJobByKey.mockResolvedValue({ jobId: key, status: 'running' });

      await expect(confirm(actor)).resolves.toEqual({ ...receipt, status: 'running' });

      expect(deletion.findJobByKey).toHaveBeenCalledWith(self, key);
      expect(deletion.confirmDeletion).not.toHaveBeenCalled();
      expect(cookies.clear).toHaveBeenCalledTimes(1);
    },
  );

  it('a known key while another user is signed in: their cookies stay', async () => {
    deletion.findJobByKey.mockResolvedValue({ jobId: key, status: 'queued' });

    await expect(confirm(other)).resolves.toEqual(receipt);

    expect(cookies.clear).not.toHaveBeenCalled();
  });

  it('no session and an unknown key: 401, nothing confirmed or cleared', async () => {
    await expect(confirm(undefined)).rejects.toThrow(InvalidSessionException);

    expect(deletion.confirmDeletion).not.toHaveBeenCalled();
    expect(cookies.clear).not.toHaveBeenCalled();
  });

  it('someone else’s id and an unknown key: 403, nothing confirmed', async () => {
    await expect(confirm(other)).rejects.toThrow(OwnershipDeniedException);

    expect(deletion.confirmDeletion).not.toHaveBeenCalled();
    expect(cookies.clear).not.toHaveBeenCalled();
  });

  it('a refused confirm keeps the cookies', async () => {
    deletion.confirmDeletion.mockRejectedValue(new IdempotencyKeyConflictException());

    await expect(confirm(self)).rejects.toThrow(IdempotencyKeyConflictException);

    expect(cookies.clear).not.toHaveBeenCalled();
  });
});
