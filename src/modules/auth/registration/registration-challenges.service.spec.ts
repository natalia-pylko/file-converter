import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';

import { ConfirmationMethod } from './confirmation-method.enum';
import { RegistrationChallenge } from './registration-challenge.entity';
import { RegistrationChallengesService } from './registration-challenges.service';

describe('RegistrationChallengesService', () => {
  let service: RegistrationChallengesService;

  const repository = {
    create: jest.fn((data: Partial<RegistrationChallenge>) => ({ ...data })),
    save: jest.fn((entity: Partial<RegistrationChallenge>) =>
      Promise.resolve({ ...entity, id: 'attempt-1' }),
    ),
    update: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const moduleRef = await Test.createTestingModule({
      providers: [
        RegistrationChallengesService,
        { provide: getRepositoryToken(RegistrationChallenge), useValue: repository },
      ],
    }).compile();

    service = moduleRef.get(RegistrationChallengesService);
  });

  it('creates an attempt valid for 10 minutes with the send slot booked', async () => {
    const now = new Date('2026-11-30T12:00:00Z');

    const challenge = await service.create('user-1', ConfirmationMethod.Otp, 'hmac', now);

    expect(repository.create).toHaveBeenCalledWith({
      userId: 'user-1',
      method: ConfirmationMethod.Otp,
      secretHash: 'hmac',
      expiresAt: new Date('2026-11-30T12:10:00Z'),
      lastSentAt: now,
    });
    expect(challenge.id).toBe('attempt-1');
  });

  it('releases the send slot of one attempt', async () => {
    await service.releaseSendSlot('attempt-1');

    expect(repository.update).toHaveBeenCalledWith({ id: 'attempt-1' }, { lastSentAt: null });
  });
});
