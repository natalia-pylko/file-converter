import { LoginChallengeConsumedReason } from './login-challenge-consumed-reason.enum';
import { LoginChallengeRevoker } from './login-challenge.revoker';
import { LoginChallengesRepository } from './login-challenges.repository';

describe('LoginChallengeRevoker', () => {
  it('consumes every open attempt of the user as user_inactive', async () => {
    const repository = { consumeOpenByUserId: jest.fn().mockResolvedValue(1) };
    const revoker = new LoginChallengeRevoker(repository as unknown as LoginChallengesRepository);

    await revoker.revokeForInactiveUser('user-1');

    expect(repository.consumeOpenByUserId).toHaveBeenCalledWith(
      'user-1',
      LoginChallengeConsumedReason.UserInactive,
      expect.any(Date),
    );
  });

  it('consumes every open attempt as email_changed when the address changes', async () => {
    const repository = { consumeOpenByUserId: jest.fn().mockResolvedValue(1) };
    const revoker = new LoginChallengeRevoker(repository as unknown as LoginChallengesRepository);

    await revoker.revokeForEmailChange('user-1');

    expect(repository.consumeOpenByUserId).toHaveBeenCalledWith(
      'user-1',
      LoginChallengeConsumedReason.EmailChanged,
      expect.any(Date),
    );
  });
});
