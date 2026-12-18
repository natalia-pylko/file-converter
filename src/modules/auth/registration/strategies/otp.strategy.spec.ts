import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';

import { OtpStrategy } from './otp.strategy';

// Code generation itself: src/core/email-challenge/challenge-secrets.spec.ts.
describe('OtpStrategy', () => {
  const strategy = new OtpStrategy();

  it('is the otp method and generates 6 digits', () => {
    expect(strategy.method).toBe(ConfirmationMethod.Otp);
    expect(strategy.generateSecret()).toMatch(/^\d{6}$/);
  });

  it('puts the code and its lifetime into the letter', () => {
    const letter = strategy.buildEmail('user@example.com', '004217');

    expect(letter.to).toBe('user@example.com');
    expect(letter.text).toContain('004217');
    expect(letter.text).toContain('10 minutes');
  });
});
