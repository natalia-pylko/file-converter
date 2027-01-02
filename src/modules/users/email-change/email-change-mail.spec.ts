import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';

import { emailChangeConfirmationEmail } from './email-change-mail';

const params = {
  to: 'new@example.com',
  challengeId: '6f1c2a4e-8b7d-4c3e-9a1f-2b3c4d5e6f70',
  confirmUrl: 'http://localhost:5174/confirm-email-change',
};

describe('email change letters', () => {
  it('OTP: the code and its lifetime, no link', () => {
    const letter = emailChangeConfirmationEmail({
      ...params,
      method: ConfirmationMethod.Otp,
      secret: '004217',
    });

    expect(letter.to).toBe('new@example.com');
    expect(letter.text).toContain('code: 004217');
    expect(letter.text).toContain('10 minutes');
    expect(letter.text).not.toContain('http');
  });

  it('magic link: challengeId.secret in the fragment, not the query', () => {
    const letter = emailChangeConfirmationEmail({
      ...params,
      method: ConfirmationMethod.MagicLink,
      secret: 'abc_DEF-123',
    });

    expect(letter.text).toContain(`${params.confirmUrl}#token=${params.challengeId}.abc_DEF-123`);
    expect(letter.text).not.toContain('?token=');
  });
});
