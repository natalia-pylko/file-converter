import { ConfirmationMethod } from '@/modules/auth/email-challenge/confirmation-method.enum';

import {
  generateLoginSecret,
  loginConfirmationEmail,
  loginLinkToken,
  parseLoginLinkToken,
} from './login-confirmation-mail';

const params = {
  to: 'user@example.com',
  attemptId: '6f1c2a4e-8b7d-4c3e-9a1f-2b3c4d5e6f70',
  confirmUrl: 'http://localhost:5174/confirm-login',
};

describe('login confirmation letters', () => {
  it('generates a 6-digit code or a 43-char link secret by method', () => {
    expect(generateLoginSecret(ConfirmationMethod.Otp)).toMatch(/^\d{6}$/);
    expect(generateLoginSecret(ConfirmationMethod.MagicLink)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('the link token splits back into the attempt and the secret', () => {
    const secret = generateLoginSecret(ConfirmationMethod.MagicLink);

    expect(parseLoginLinkToken(loginLinkToken(params.attemptId, secret))).toEqual({
      attemptId: params.attemptId,
      secret,
    });
  });

  it('OTP: the code and its lifetime, no link', () => {
    const letter = loginConfirmationEmail({
      ...params,
      method: ConfirmationMethod.Otp,
      secret: '004217',
    });

    expect(letter.to).toBe(params.to);
    expect(letter.text).toContain('code: 004217');
    expect(letter.text).toContain('10 minutes');
    expect(letter.text).not.toContain(params.confirmUrl);
  });

  it('magic link: attemptId.secret in the fragment, not the query', () => {
    const letter = loginConfirmationEmail({
      ...params,
      method: ConfirmationMethod.MagicLink,
      secret: 'abc_DEF-123',
    });

    expect(letter.text).toContain(`${params.confirmUrl}#token=${params.attemptId}.abc_DEF-123`);
    expect(letter.text).not.toContain('?token=');
  });
});
