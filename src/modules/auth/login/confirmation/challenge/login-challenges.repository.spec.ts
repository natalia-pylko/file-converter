import { IsNull, Repository } from 'typeorm';

import { LoginChallengeConsumedReason } from './login-challenge-consumed-reason.enum';
import { LoginChallenge } from './login-challenge.entity';
import { LoginChallengesRepository } from './login-challenges.repository';

describe('LoginChallengesRepository.consumeOpenByUserId', () => {
  const challenges = { update: jest.fn() };
  const repository = new LoginChallengesRepository(
    challenges as unknown as Repository<LoginChallenge>,
  );
  const now = new Date('2026-12-18T10:00:00Z');

  beforeEach(() => jest.resetAllMocks());

  it('touches only open attempts of the user and records the reason and time', async () => {
    challenges.update.mockResolvedValue({ affected: 1 });

    await expect(
      repository.consumeOpenByUserId('user-1', LoginChallengeConsumedReason.UserInactive, now),
    ).resolves.toBe(1);
    expect(challenges.update).toHaveBeenCalledWith(
      { userId: 'user-1', consumedAt: IsNull() },
      { consumedAt: now, consumedReason: LoginChallengeConsumedReason.UserInactive },
    );
  });

  it('no open attempt: 0, not an error', async () => {
    challenges.update.mockResolvedValue({ affected: undefined });

    await expect(
      repository.consumeOpenByUserId('user-1', LoginChallengeConsumedReason.UserInactive, now),
    ).resolves.toBe(0);
  });
});
