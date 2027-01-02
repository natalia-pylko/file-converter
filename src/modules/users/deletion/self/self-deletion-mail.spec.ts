import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';

import { selfDeletionConfirmationEmail } from './self-deletion-mail';

const params = {
  to: 'self@example.com',
  challengeId: '6f1c2a4e-8b7d-4c3e-9a1f-2b3c4d5e6f70',
  confirmUrl: 'http://localhost:5174/confirm-deletion',
};

describe('self deletion letters', () => {
  it('OTP: the code, its lifetime and the warning, no link', () => {
    const letter = selfDeletionConfirmationEmail({
      ...params,
      method: ConfirmationMethod.Otp,
      secret: '004217',
    });

    expect(letter.to).toBe('self@example.com');
    expect(letter.text).toContain('code: 004217');
    expect(letter.text).toContain('10 minutes');
    expect(letter.text).toContain('cannot be undone');
    expect(letter.text).not.toContain('http');
  });

  it('magic link: challengeId.secret in the fragment, not the query, and the warning', () => {
    const letter = selfDeletionConfirmationEmail({
      ...params,
      method: ConfirmationMethod.MagicLink,
      secret: 'abc_DEF-123',
    });

    expect(letter.text).toContain(`${params.confirmUrl}#token=${params.challengeId}.abc_DEF-123`);
    expect(letter.text).toContain('cannot be undone');
    expect(letter.text).not.toContain('?token=');
  });
});
